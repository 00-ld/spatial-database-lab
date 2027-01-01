// Invoked by live-portal.ps1 -Browser against two real, local services.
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
const browser = await chromium.launch({ channel: "chrome", headless: true });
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
