import { chromium } from "playwright";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const file = process.argv[2] ?? "results/share/化工园区空间管理系统.html";
const browser = await chromium.launch(
  process.argv[3] ? { executablePath: process.argv[3] } : { channel: "msedge" },
);
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, offline: true });
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push("External request");
  });
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 140)));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text().slice(0, 160));
  });
  const loc = (q) => page.locator(q);
  const check = (q, hasText) => loc(q).filter({ hasText }).waitFor();
  const click = (q) => loc(q).click();
  try {
    await page.goto(pathToFileURL(resolve(file)).href);
    await check("#summary", /34 个路口.*46 条路段/);
    await check("#openAudit", /100\s*\/\s*1,?062/);
    await check("#length", /1,?703/);
    await page.screenshot({ path: "results/portable-map.png" });
    await click("#openAudit");
    await check("#recommend", /12.*68/);
    await click('[data-scope="only"]');
    await check("#position", /1\s*\/\s*2/);
    await click("#closeAudit");
    await click("#openSchedule");
    await loc("#depart").fill("2026-12-16T23:50");
    await click("#calculate");
    await check("#itinerary", /00:06:13/);
    await click("#closeSchedule");
    await click("[data-view=field]");
    await check("#moving", /496\s*\/\s*728/);
    await click('#levels button[value="20"]');
    await click("#maxPoint");
    await check("#point", /638/);
    await check("#speed", /2\.4236/);
    await click("[data-view=scene]");
    await check("#sceneNear", /^8$/);
    await check("#scenePlanar", /^13$/);
    assert.equal(await loc("#sceneRows button").first().getAttribute("data-id"), "TK-070L");
    await loc("#sceneRows button").first().click();
    await page.screenshot({ path: "results/portable-scene.png" });
    await loc("#sceneRadius").selectOption("20");
    await click("#sceneQuery");
    await check("#sceneNear", /^0$/);
    await loc("#sceneFrame").press("Home");
    await check("#sceneSpeed", /^0\.0000$/);
    await page.setViewportSize({ width: 390, height: 850 });
    await click("[data-view=route]");
    assert.match(await loc("#summary").textContent(), /34 个路口.*46 条路段/);
    assert.equal(await loc("#park").isVisible(), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.screenshot({ path: "results/portable-mobile.png" });
    assert.deepEqual(errors, []);
    console.log("PASS: offline file, no HTTP requests, map, coverage, schedule, flow, sphere, mobile switch");
  } catch (error) {
    console.error(errors, await loc("#message").innerText(), error.message.slice(0, 200));
    throw error;
  }
} finally {
  await browser.close();
}
