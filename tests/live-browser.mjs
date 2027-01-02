// Invoked by live-portal.ps1 -Browser against two real, local services.
import { checkField } from "./field-browser.mjs";
import { recordDispatch } from "./recording.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const user = process.env.PARK_UI_USERNAME;
const secret = process.env.PARK_UI_PASSWORD;
delete process.env.PARK_UI_USERNAME;
delete process.env.PARK_UI_PASSWORD;
assert(user && secret, "Run via tests/live-portal.ps1 -Browser");
const out = fileURLToPath(new URL("../results/ui/", import.meta.url));
await mkdir(out, { recursive: true });
const portal = "http://127.0.0.1:8081";
const spatial = "http://localhost:8765";
const browser = await chromium.launch({ channel: "chrome", headless: true, executablePath: process.env.PARK_UI_CHROME });
try {
  const page = await browser.newPage({
    locale: "zh-CN", timezoneId: "Asia/Shanghai", serviceWorkers: "block",
    viewport: { width: 1440, height: 940 }, deviceScaleFactor: 1.25,
  });
  page.setDefaultTimeout(20000);
  const errors = [];
  const measurements = {};
  const font = process.env.PARK_UI_FONT;
  const fontData = font ? (await readFile(font)).toString("base64") : null;
  page.on("pageerror", (error) => errors.push(error.name));
  // All permitted traffic goes to the application. Never substitute an API response.
  await page.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    return [portal, spatial].includes(origin) ? route.continue() : route.abort();
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname.startsWith("/api/") && response.status() >= 400)
      errors.push(url.pathname + " " + response.status());
  });
  const loc = (id) => page.locator("#" + id);
  const click = (id) => loc(id).click();
  const text = (id, hasText) => loc(id).filter({ hasText }).waitFor();
  const nav = (key) => page.locator('[data-page="' + key + '"]').click();
  const waitApi = (path, params) => page.waitForResponse((response) => {
    const url = new URL(response.url());
    return response.request().method() === "GET" && response.ok() &&
      url.origin === spatial && url.pathname === path &&
      Object.entries(params).every(([k, v]) => url.searchParams.get(k) === v);
  });
  const snap = async (name, element = page) => {
    await page.mouse.move(2, 2);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await element.screenshot({ path: out + name + ".png", animations: "disabled" });
    console.log("Captured", name);
  };
  // Use the optional local font on runners without Windows East Asian fonts.
  async function ensureFont() {
    const readable = await page.evaluate(async (base64) => {
      if (base64) {
        const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        const face = new FontFace("Microsoft YaHei", bytes);
        document.fonts.add(await face.load());
      }
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      ctx.font = '32px "Microsoft YaHei", sans-serif';
      const glyph = (char) => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillText(char, 0, 40);
        return canvas.toDataURL();
      };
      return glyph("化") !== glyph("工");
    }, fontData);
    if (!readable) console.warn("Chinese glyphs missing. Set PARK_UI_FONT for report screenshots.");
  }

  const preflight = await page.request.fetch(spatial + "/api/devices", {
    method: "OPTIONS", maxRedirects: 0,
    headers: {
      Origin: portal,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "token",
    },
  });
  assert.equal(preflight.status(), 204);
  assert.equal(preflight.headers()["access-control-allow-origin"], portal);
  assert.match(preflight.headers()["access-control-allow-headers"], /\btoken\b/i);
  assert.match(preflight.headers()["access-control-allow-methods"], /\bGET\b/i);
  console.log("PASS: spatial preflight accepts the portal origin and token header.");
  await page.goto(portal + "/staff/login.html#flow");
  await loc("access").waitFor();
  await ensureFont();
  await snap("13_login");
  await page.locator('[name="username"]').fill(user);
  await page.locator('[name="password"]').fill(secret);
  await click("submitAccess");
  await text("openAudit", /100\s*\/\s*1,?062/);
  await ensureFont();
  await snap("preview");
  // The spatial listener may be absent on a machine running only the personnel service.
  const isolated = await browser.newPage({
    storageState: await page.context().storageState(), viewport: { width: 1440, height: 900 },
  });
  try {
    await isolated.route(spatial + "/**", (route) => route.abort("connectionrefused"));
    await isolated.goto(portal + "/staff/index.html#flow");
    const visibleText = (selector, hasText) => isolated.locator(selector)
      .filter({ hasText }).waitFor({ timeout: 10000 });
    await visibleText("#summary", /34 个路口.*46 条路段/);
    await visibleText("#openAudit", /100\s*\/\s*1,?062/);
    await visibleText("#sampleNotice", /8765/);
    await isolated.screenshot({ path: out + "blocked-after.png" });
    await isolated.locator("#openAudit").click();
    await visibleText("#recommend", /12.*68/);
    await isolated.locator("#closeAudit").click();
    await isolated.locator('[data-page="scene"]').click();
    await visibleText("#sceneNear", /^8$/);
    await visibleText("#scenePlanar", /^13$/);
    await isolated.locator('[data-page="field"]').click();
    await visibleText("#moving", /496\s*\/\s*728/);
    await isolated.unroute(spatial + "/**");
    await isolated.locator("#prevFrame").click();
    await visibleText("#frameNo", /08/);
    await isolated.locator("#sampleNotice").waitFor({ state: "detached" });
    console.log("PASS: blocked 8765, map, coverage, scene, flow and live recovery");
  } finally {
    await isolated.close();
  }

  await nav("scene");
  await text("sceneNear", /^8$/);
  await text("scenePlanar", /^13$/);
  await text("sceneSpeed", /^2\.4236$/);
  assert.equal(await loc("sceneX").textContent(), "457977.93");
  assert.equal(await loc("sceneY").textContent(), "3854484.90");
  await snap("scene");
  const nearest = page.locator("#sceneRows button").first();
  assert.equal(await nearest.getAttribute("data-id"), "TK-070L");
  await nearest.click();
  await snap("scene-focus");
  await loc("sceneRadius").selectOption("20");
  await loc("scenePoint").fill("728");
  const [emptyResponse] = await Promise.all([
    waitApi("/api/scene", { point: "728", radius: "20" }),
    click("sceneQuery"),
  ]);
  assert.deepEqual((await emptyResponse.json()).nearby, []);
  await text("sceneNear", /^0$/);
  await loc("sceneFrame").press("Home");
  await text("sceneFrameNo", /^00$/);
  await click("sceneReset");
  await nav("flow");
  console.log("PASS: XYZ coordinates, 3D sphere, nearest device, empty sphere and frame change.");
  await click("openAudit");
  const ready = () => page.locator("#auditBody:not([inert]):not([hidden])").waitFor();
  await ready();
  await page.locator('[data-scope="only"]').click();
  await ready();
  await text("position", /1\s*\/\s*2/);
  await snap("10_patrol_coverage", loc("audit"));
  await click("closeAudit");
  await click("openSchedule");
  await loc("depart").fill("2026-12-16T23:50");
  await click("calculate");
  await text("itinerary", /00:06:13/);
  await snap("11_schedule", loc("schedule"));
  await click("closeSchedule");

  await loc("quickDevice").fill("IR-TK-411");
  const [targetResponse] = await Promise.all([
    waitApi("/api/devices", { scope: "all", keyword: "IR-TK-411" }),
    loc("quickDevice").press("Enter"),
  ]);
  const target = (await targetResponse.json()).rows.find((r) => r.id === "IR-TK-411");
  assert.equal(target.stopId, 22);
  await text("gapTitle", /IR-TK-411/);
  await text("gapDistance", /87\.9.*12\.6/);
  const { stopId, gained, lost, currentMeters, afterMeters, extraMeters } = target;
  assert.equal(await loc("gapGain").innerText(), "+" + gained);
  assert.equal(await loc("gapLoss").innerText(), String(lost));
  assert.deepEqual([gained, lost], [24, 8]);
  measurements.target = {
    device: target.id, stopId, currentMeters, afterMeters, extraMeters,
    gapGain: gained, gapLoss: lost, netGain: gained - lost,
  };
  console.log("Target detour:", JSON.stringify(measurements.target));
  await text("lossIds", /、/);
  measurements.target.displaced = (await loc("lossIds").innerText()).split("、");
  assert.equal(new Set(measurements.target.displaced).size, lost);
  await snap("12_gap");
  await click("applyGap");
  await text("length", /1,?704/);
  await click("undoGap");
  await text("length", /1,?703/);
  await loc("quickDevice").fill("");
  const [readyResult] = await Promise.all([
    waitApi("/api/devices", { scope: "ready", keyword: "" }),
    loc("quickDevice").press("Enter"),
  ]);
  const result = await readyResult.json();
  assert(result.total > 0 && result.rows.length && result.rows.every((item) => item.stopId > 0));
  await text("deviceStatus", String(result.total));
  measurements.coverage = {
    inMap: result.sites, covered: result.covered, missed: result.sites - result.covered,
    ready: result.total, remaining: result.sites - result.covered - result.total,
  };
  // Union of the 29 candidate device sets minus the original set, from source geometry.
  assert.deepEqual(measurements.coverage, {
    inMap: 1062, covered: 100, missed: 962, ready: 289, remaining: 673,
  });
  console.log("Single-stop coverage:", JSON.stringify(measurements.coverage));

  await nav("flow");
  await click("chooseRequired");
  const choices = page.locator("#requiredRows input");
  await text("requiredTotal", /448/);
  await choices.first().check();
  await click("requiredNext");
  await text("requiredPage", /^2\s*\//);
  await choices.first().check();
  await text("requiredCount", /已选 2/);
  await click("requiredPrev");
  await text("requiredPage", /^1\s*\//);
  assert(await choices.first().isChecked());
  await click("requiredClear");
  const enterIds = async (ids) => {
    await loc("requiredQuery").fill(ids);
    await loc("requiredQuery").press("Enter");
  };
  await enterIds("IR-TK-329,PTZ-03,NOT-FOUND");
  await text("requiredVisits", /半径内无道路/);
  await text("requiredVisits", /位于底图外/);
  await text("requiredVisits", /未找到编号/);
  assert(await loc("requiredApply").isDisabled());
  await click("requiredCancel");
  await text("length", /1,?703/);
  await click("chooseRequired");
  const group = ["IR-TK-411", "TK-513L", "TK-005L"];
  const [candidates] = await Promise.all([
    waitApi("/api/patrol/targets", { radius: "25", ids: JSON.stringify(group) }),
    enterIds(group.join("，") + " tk-005l"),
  ]);
  const targets = (await candidates.json()).targets;
  assert.deepEqual(targets.map((t) => t.roads.map((r) => r.road)), [[35], [39], [20]]);
  await text("requiredLength", /1,?897/);
  await text("requiredTotal", /448/);
  await snap("16_required", loc("requiredDialog"));
  await click("requiredApply");
  await text("length", /1,?897/);
  await text("visitOrder", /TK-005L.*IR-TK-411.*TK-513L/);
  await text("openAudit", /1,?062/);
  await snap("17_dispatch");
  const [download] = await Promise.all([page.waitForEvent("download"), click("download")]);
  const plan = JSON.parse(await readFile(await download.path(), "utf8"));
  assert.deepEqual(plan.requiredIds, group);
  assert.equal(plan.meters, 1897);
  const traversals = plan.legs.flatMap((leg) => leg.roads.map((id) => Number(id.slice(2))));
  assert.equal(traversals.filter((n) => n === 2).length, 2);
  assert.deepEqual(plan.visits.map((v) => v.road), [20, 35, 39]);
  await click("openSchedule");
  await text("itinerary", /00:07:23/);
  await text("visitTimes", /TK-513L/);
  assert.equal(await page.locator("#visitTimes tr").count(), 3);
  await snap("18_required_schedule", loc("schedule"));
  measurements.required = {
    ids: group, radius: plan.radiusMeters, meters: plan.meters, stops: plan.order,
    traversals, visits: plan.visits, times: await page.locator("#visitTimes td:nth-child(4)").allTextContents(),
  };
  await click("closeSchedule");
  await click("openAudit");
  await ready();
  assert(await loc("useAlternate").isHidden());
  await click("closeAudit");
  await page.locator("#routeOptions summary").click();
  await loc("barrier").selectOption("e-035");
  await text("length", /不可达/);
  assert(await loc("download").isDisabled());
  await click("chooseRequired");
  await text("requiredVisits", /封路后不可达/);
  assert(await loc("requiredApply").isDisabled());
  await click("requiredCancel");
  await click("clearBlocked");
  await text("length", /1,?897/);
  await click("chooseRequired");
  await text("requiredLength", /1,?897/);
  await loc("requiredKeep").uncheck();
  await click("requiredApply");
  assert.equal(await page.locator("#stops .stop").count(), 2);
  measurements.required.endpointsOnly = await loc("length").innerText();
  await click("undoGap");
  await text("length", /1,?897/);
  await click("chooseRequired");
  await click("requiredClear");
  await click("requiredApply");
  await text("length", /1,?703/);
  console.log("PASS: multiple targets, cross-page selection, blocked roads, schedule, export and undo.");

  // All plans below use the authenticated SQL response, including the drag.
  const fleetReady = async (total, count) => {
    await page.locator('#fleetDialog[data-state="ready"]').waitFor();
    for (const [field, n] of [["fleetTotal", total], ["fleetAssigned", count], ["fleetUnassigned", total - count]])
      assert.equal(Number(await loc(field).textContent()), n, field);
  };
  const fleetDownload = async () => {
    const [job] = await Promise.all([page.waitForEvent("download"), click("fleetExport")]);
    const data = JSON.parse(await readFile(await job.path(), "utf8"));
    const visits = data.routes.flatMap((r) => r.visits);
    assert.equal(data.assigned, visits.length);
    assert.equal(data.total, data.assigned + data.unassigned.length);
    assert.equal(data.total, new Set([...visits, ...data.unassigned].map((t) => t.id)).size);
    assert.equal(data.complete, data.unassigned.length === 0);
    return data;
  };
  const stats = (data) => ({
    radius: data.radiusMeters, total: data.total, assigned: data.assigned,
    pending: data.unassigned.length, meters: data.totalMeters,
    cars: data.routes.map((r) => ({
      id: r.id, count: r.visits.length, meters: r.meters, exact: r.exact,
      roads: r.legs.flatMap((leg) => leg.roads),
    })),
  });
  const chapter = await recordDispatch(page);
  await chapter("home", loc("openFleet"));
  await click("openFleet");
  await fleetReady(1062, 847);
  await chapter("park");
  const park50 = await fleetDownload();
  measurements.fleet = { park50: stats(park50) };
  await snap("19_fleet", loc("fleetDialog"));
  await click("fleetIssues");
  await text("fleetDetailName", /未分配/);
  await click("fleetOverview");
  await loc("fleetRadius").selectOption("100");
  await fleetReady(1062, 1062);
  measurements.fleet.park100 = stats(await fleetDownload());
  await loc("fleetRadius").selectOption("50");
  await fleetReady(1062, 847);
  let map = await loc("fleetMap").boundingBox();
  const drag = async (x, y) => page.mouse.move(map.x + map.width * x / 1000, map.y + map.height * y / 540);
  const selection = waitApi("/api/patrol/area", { radius: "50" });
  await chapter("draw");
  await drag(500, 100);
  await page.mouse.down();
  if (process.env.PARK_CAPTURE === "1") {
    for (let i = 1; i < 24; i++) {
      await drag(500 + 200 * i / 24, 100 + 120 * i / 24);
      await page.waitForTimeout(42);
    }
  }
  await drag(700, 220);
  await page.mouse.up();
  const areaRows = (await (await selection).json()).targets;
  assert.equal(areaRows.length, 56);
  await fleetReady(56, 56);
  await chapter("zone");
  await snap("20_area", loc("fleetDialog"));
  const zone = await fleetDownload();
  measurements.fleet.area = stats(zone);
  assert.deepEqual(zone.routes.map((r) => r.visits.length), [14, 14, 14, 14]);
  for (const r of zone.routes) {
    for (const v of r.visits) {
      assert(areaRows.find((t) => t.id === v.id)?.roads.some((e) => e.road === v.road && e.meters === v.meters));
    }
  }
  await writeFile(out + "dispatch.json", JSON.stringify(zone, null, 2) + "\n");
  await page.locator('#fleetRoutes button[data-car="01"]').click();
  await page.locator("#fleetList li").first().waitFor();
  await snap("21_driver", loc("fleetDialog"));
  await click("fleetOverview");
  const [sheets] = await Promise.all([page.waitForEvent("popup"), click("fleetPrint")]);
  await sheets.locator("section").first().waitFor();
  assert.equal(await sheets.locator("section").count(), 4);
  assert.equal(await sheets.locator("tbody tr").count(), 56);
  await sheets.close();
  // A real SQL selection, captured before changing any of its job durations.
  assert.equal(areaRows.reduce((sum, t) => sum + t.serviceSeconds, 0), 7260);
  await chapter("timed", loc("fleetTimed"));
  await click("fleetTimed");
  await fleetReady(56, 56);
  await text("fleetRecommendation", /3/);
  assert.equal(await page.locator("#fleetOptions tbody tr").count(), 4);
  await chapter("recommended");
  await snap("22_recommend", loc("fleetDialog"));
  const timed = await fleetDownload();
  const { timing } = timed;
  assert(timing.onTime && timing.budgetSeconds === 3600);
  assert.equal(timed.routes.length, 3);
  assert.equal(timed.routes.reduce((sum, r) => sum + r.serviceSeconds, 0), 7260);
  const finishes = timed.routes.map((r) => r.finishSeconds);
  assert.equal(Math.max(...finishes), timing.finishSeconds);
  assert.equal(Math.max(...finishes) - Math.min(...finishes), timing.spreadSeconds);
  for (const route of timed.routes) {
    let work = 0;
    for (const v of route.visits) {
      assert.equal(v.serviceSeconds, areaRows.find((t) => t.id === v.id).serviceSeconds);
      assert.equal(v.arrivalSeconds, Math.round(v.atMeters * 3.6 / timed.speedKmh) + work);
      work += v.serviceSeconds;
      assert.equal(v.finishSeconds, Math.round(v.atMeters * 3.6 / timed.speedKmh) + work);
    }
    assert.equal(route.finishSeconds, Math.round(route.meters * 3.6 / timed.speedKmh) + work);
  }
  await writeFile(out + "timed.json", JSON.stringify(timed, null, 2) + "\n");
  const driver = page.locator("#fleetRoutes button[data-car]:enabled").first();
  await chapter("pick", driver);
  await driver.click();
  await page.locator("#fleetList li").first().waitFor();
  await chapter("car");
  await page.locator("#fleetList button").first().click();
  await chapter("pin");
  await snap("23_timetable", loc("fleetDialog"));
  await loc("fleetList").evaluate((e) => e.scrollTo({top:e.scrollHeight, behavior:"smooth"}));
  await chapter("scroll");
  await click("fleetOverview");
  const [paper] = await Promise.all([page.waitForEvent("popup"), click("fleetPrint")]);
  await paper.locator("section").first().waitFor();
  assert.equal(await paper.locator("section").count(), 3);
  assert.equal(await paper.locator("tbody tr").count(), 56);
  await paper.close();
  const day = timing.departure.slice(0, 10);
  await chapter("edit", loc("fleetEdit"));
  await click("fleetEdit");
  await chapter("editor");
  await loc("fleetSearch").fill("TK-499");
  await page.locator('#fleetDurations input[data-id="TK-499H"]').fill("8");
  await chapter("adjust");
  await click("fleetSave");
  await fleetReady(56, 56);
  await chapter("replanned");
  const adjusted = await fleetDownload();
  assert.equal(adjusted.routes.flatMap((r) => r.visits).find((v) => v.id === "TK-499H").serviceSeconds, 480);
  assert.equal(adjusted.routes.reduce((sum, r) => sum + r.serviceSeconds, 0), 7620);
  await click("fleetEdit");
  await click("fleetDefaults");
  await click("fleetSave");
  await fleetReady(56, 56);
  await chapter("limit", loc("fleetDeadline"));
  await loc("fleetDeadline").fill(day + "T08:30");
  await fleetReady(56, 56);
  await text("fleetRecommendation", /超时/);
  await chapter("late");
  await snap("24_late", loc("fleetDialog"));
  const late = await fleetDownload();
  assert(!late.timing.onTime && late.timing.finishSeconds > 1800);
  await loc("fleetDeadline").fill(day + "T09:30");
  await fleetReady(56, 56);
  await chapter("relax");
  const longer = await fleetDownload();
  assert(longer.timing.onTime && longer.routes.length === 2);
  await loc("fleetDeadline").fill(day + "T09:00");
  await fleetReady(56, 56);
  await loc("fleetRadius").selectOption("25");
  await fleetReady(56, 22);
  await chapter("partial");
  const partial = await fleetDownload();
  assert(!partial.complete && !partial.timing.onTime);
  await loc("fleetRadius").selectOption("50");
  await fleetReady(56, 56);
  await loc("fleetDeparture").fill(day + "T09:00");
  await page.locator('#fleetDialog[data-state="invalid"]').waitFor();
  assert(await loc("fleetExport").isDisabled());
  await loc("fleetDeparture").fill(day + "T08:00");
  await loc("fleetService").fill("1");
  await fleetReady(56, 56);
  const uniform = await fleetDownload();
  assert.equal(uniform.routes.reduce((sum, r) => sum + r.serviceSeconds, 0), 3360);
  await loc("fleetService").fill("");
  await fleetReady(56, 56);
  await loc("fleetDeparture").fill("2027-01-01T23:40");
  await loc("fleetDeadline").fill("2027-01-02T00:40");
  await fleetReady(56, 56);
  await text("fleetFinish", /00:30:30/);
  const overnight = await fleetDownload();
  assert(overnight.timing.onTime && overnight.timing.finishSeconds === 3030);
  if (process.env.PARK_ISOLATED_HISTORY === "1") {
    await loc("fleetDeparture").fill(day + "T08:00");
    await loc("fleetDeadline").fill(day + "T09:00");
    await fleetReady(56, 56);
    await checkField({page, spatial, loc, click, chapter, fleetReady, fleetDownload, day, snap, out, areaRows, fontData});
  } else await chapter("end");
  await click("fleetAll");
  await fleetReady(1062, 847);
  const parkTimed = await fleetDownload();
  assert.equal(parkTimed.timing.onTime, false);
  assert.equal(parkTimed.unassigned.length, 215);
  await loc("fleetRadius").selectOption("100");
  await fleetReady(1062, 1062);
  const allTimed = await fleetDownload();
  assert(!allTimed.timing.onTime && allTimed.complete);
  measurements.parkTimed = stats(allTimed);
  await loc("fleetRadius").selectOption("50");
  await click("fleetRegular");
  await fleetReady(1062, 847);
  map = await loc("fleetMap").boundingBox();
  await drag(500, 100);
  await page.mouse.down();
  await drag(700, 220);
  await page.mouse.up();
  await fleetReady(56, 56);
  measurements.deadline = { timing, adjusted: adjusted.timing, late: late.timing,
    relaxed: longer.timing, partial: partial.timing, uniform: uniform.timing };
  console.log("PASS: timed plan, every service stop, 3 printed sheets, overrides, late and unreachable tasks.");
  for (const id of ["03", "04"]) await page.locator('#fleetCars input[value="' + id + '"]').uncheck();
  await fleetReady(56, 56);
  const pair = await fleetDownload();
  assert.deepEqual(pair.routes.map((r) => r.visits.length), [28, 28]);
  measurements.fleet.pair = stats(pair);
  await loc("fleetRadius").selectOption("25");
  await fleetReady(56, 22);
  await loc("fleetRadius").selectOption("50");
  await fleetReady(56, 56);
  await click("fleetClose");
  await click("chooseRequired");
  await enterIds(areaRows.map((t) => t.id).join(",") + ",UNKNOWN-ID");
  await fleetReady(57, 22);
  assert.equal(await loc("fleetRadius").inputValue(), "25");
  await loc("fleetRadius").selectOption("50");
  await fleetReady(57, 56);
  const fromList = await fleetDownload();
  assert(await loc("issueOrder").isDisabled());
  assert.equal(fromList.selection, "ids");
  assert.equal(fromList.unassigned[0].id, "UNKNOWN-ID");
  await click("fleetClose");
  await text("length", /1,?703/);
  await click("chooseRequired");
  await text("requiredTotal", /448/);
  for (let i = 0; i < 8; i++) await choices.nth(i).check();
  await click("requiredNext");
  await text("requiredPage", /^2\s*\//);
  await choices.first().check();
  await text("requiredCount", /已选 9/);
  await click("requiredApply");
  await fleetReady(9, 9);
  await click("issueOrder");
  await loc("issueName").fill("储罐区设备巡检");
  await click("issueSubmit");
  await Promise.race([
    text("mapCount", /0 \/ 9/),
    text("issueError", /.+/),
    text("orderList", /读取失败/),
  ]);
  if (!(await loc("mapCount").isVisible()) || errors.length) {
    await snap("order-failure");
    throw new Error("Order failed: " + (await loc("issueError").textContent()) + " " + errors.join(","));
  }
  await page.locator("#stopRows button", { hasText: "正常" }).first().click();
  await click("reportSubmit");
  await text("mapCount", /1 \/ 9/);
  await page.locator("#stopRows button", { hasText: "异常" }).first().click();
  await loc("reportNote").fill("固定支架松动，需复核");
  await click("reportSubmit");
  await text("stopRows", /固定支架/);
  await page.reload();
  await text("stopRows", /固定支架/);
  await text("mapCount", /1 \/ 9/);
  assert.equal(await page.locator("#shiftDots circle").count(), 9);
  await page.locator("#stopRows td:first-child button").first().click();
  await page.locator("#shiftFocus text").waitFor();
  await loc("stopSearch").fill("does-not-exist");
  await text("stopCount", /没有符合/);
  await loc("stopSearch").fill("");
  await page.locator("#shiftRoads polyline").first().waitFor({ state: "attached" });
  await page.locator("#workspace > main").evaluate((main) => main.scrollTo(0, 0));
  await snap("desk");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.locator("main").evaluate((main) => main.scrollWidth <= main.clientWidth));
  await snap("desk-mobile");
  await page.setViewportSize({ width: 1440, height: 940 });
  await click("newDispatch");
  await loc("fleetClose").waitFor();
  await click("fleetClose");
  console.log("PASS: inspection order, issue, reload, mobile and new dispatch.");
  console.log("PASS: fleet SQL, full map, rectangle, vehicle change, manifest, print and large pasted list.");

  await nav("field");
  await text("frameNo", /09/);
  await text("moving", /496\s*\/\s*728/);
  await snap("14_field");
  await page.locator('#levels button[value="20"]').click();
  await text("moving", /124\s*\/\s*182/);
  const [layer] = await Promise.all([
    waitApi("/api/flow", { height: "20", frame: "8" }),
    click("prevFrame"),
  ]);
  const slice = await layer.json();
  assert.equal(slice.points.length, 182);
  assert(slice.points.every((point) => point.z === 20));
  measurements.slice = { frame: slice.frame, height: 20, count: slice.points.length };
  await text("frameNo", /08/);
  await click("nextFrame");
  await text("frameNo", /09/);
  await click("maxPoint");
  await text("point", /638/);
  await text("speed", /2\.4236/);
  await snap("15_slice");
  await click("logout");
  await loc("access").waitFor();
  assert.deepEqual(errors, []);
  await writeFile(out + "measurements.json", JSON.stringify(measurements, null, 2) + "\n");
  console.log("PASS: Chrome login, coverage, schedule, detour, undo, layer query and logout.");
} catch (error) {
  // No credentials, request headers or login form snapshots in CI failure logs.
  console.error("Browser check failed:", String(error).replaceAll(secret, "[redacted]").slice(0, 650));
  process.exitCode = 1;
} finally {
  await browser.close();
}
