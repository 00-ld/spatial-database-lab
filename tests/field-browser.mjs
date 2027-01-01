// Called only on the workflow's isolated, disposable -CheckCoverage instance.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";

export async function checkField({ page, spatial, loc, click, chapter, fleetReady,
    fleetDownload, day, snap, out, areaRows, fontData }) {
  const historyPath = "/api/patrol/history";
  const anonymous = await page.request.post(spatial + historyPath,
    { data: { id: "TK-499H", seconds: 1, eventId: crypto.randomUUID() } });
  assert.equal(anonymous.status(), 401);
  const ready = () => fleetReady(56, 56);
  const save = (name, data) => writeFile(out + name + ".json", JSON.stringify(data, null, 2) + "\n");
  await loc("fleetDeadline").fill(day + "T09:15");
  await ready();
  await chapter("enable", loc("fleetField"));
  await loc("fleetField").check();
  await ready();
  await chapter("field");
  const baseline = await fleetDownload();
  assert.equal(baseline.timing.parkingSeconds, 30);
  assert.equal(baseline.timing.walkSpeed, 4.5);
  const pick = data => data.routes.flatMap(r => r.visits).find(v => v.id === "TK-499H");
  assert.equal(pick(baseline).serviceSeconds, 120);
  const samples = [];
  for (const [minutes, median] of [[3, 180], [4, 210], [15, 240]]) {
    await click("fleetRecord");
    await loc("recordDevice").fill("TK-499H");
    await loc("recordMinutes").fill(String(minutes));
    await chapter("input" + minutes);
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === historyPath && r.request().method() === "POST"),
      click("recordSave"),
    ]);
    assert(response.ok(), "Record returned HTTP " + response.status());
    const { historyCount, serviceSeconds } = await response.json();
    assert.equal(historyCount, samples.length + 1);
    assert.equal(serviceSeconds, median);
    samples.push({ minutes, historyCount, serviceSeconds });
    await loc("recordSave").waitFor({ state: "hidden" });
    await ready();
    const visit = pick(await fleetDownload());
    assert.equal(visit.historyCount, historyCount);
    assert.equal(visit.serviceSeconds, median);
    assert.equal(visit.serviceSource, "history");
    await chapter("median" + minutes);
  }
  console.log("PASS: authenticated SQL writes, count, median and updated browser estimate.");
  await snap("25_field", loc("fleetDialog"));
  const initial = await fleetDownload();
  await save("field", initial);
  await save("samples", samples);
  const verify = data => {
    for (const r of data.routes) {
      assert.equal(r.parkingSeconds, 30 * r.visits.length);
      let walk = 0, service = 0;
      for (const v of r.visits) {
        const road = areaRows.find(t => t.id === v.id).roads.find(e => e.road === v.road);
        assert.equal(road.meters, v.meters);
        assert.equal(v.walkingSeconds, Math.round(7.2 * road.meters / 4.5));
        assert.equal(v.parkingSeconds, 30);
        service += v.serviceSeconds;
        walk += v.walkingSeconds;
      }
      assert.equal(r.walkingSeconds, walk);
      assert.equal(r.serviceSeconds, service);
      assert.equal(r.finishSeconds, r.drivingSeconds + r.parkingSeconds + walk + service + (r.delaySeconds || 0));
    }
  };
  verify(initial);
  await click("fleetLive");
  for (const r of initial.routes) await loc("done" + r.id).fill("3");
  const delayed = initial.routes[0].id;
  await loc("delay" + delayed).fill("15");
  await chapter("progress");
  await snap("26_progress");
  await click("liveApply");
  await ready();
  await loc("fleetChange").waitFor();
  await chapter("result");
  await snap("27_result", loc("fleetDialog"));
  const revised = await fleetDownload();
  await save("revised", revised);
  verify(revised);
  const origin = new Map(initial.routes.flatMap(r => r.visits.map(v => [v.id, r.id])));
  const changes = [];
  for (const r of revised.routes) {
    const old = initial.routes.find(x => x.id === r.id);
    assert.equal(r.delaySeconds, r.id === delayed ? 900 : 0);
    assert.equal(r.completed, 3);
    assert.deepEqual(r.visits.filter(v => v.completed).map(v => v.id), old.visits.slice(0,3).map(v => v.id));
    for (const v of r.visits) if (origin.get(v.id) !== r.id)
      changes.push({ id: v.id, from: origin.get(v.id), to: r.id });
  }
  const byId = (a,b) => a.id.localeCompare(b.id);
  assert.deepEqual([...revised.timing.transfers].sort(byId), changes.sort(byId));
  assert.equal(revised.timing.previousFinishSeconds, Math.max(...initial.routes.map(
    r => r.finishSeconds + (r.id === delayed ? 900 : 0))));
  assert(revised.timing.finishSeconds < revised.timing.previousFinishSeconds);
  assert(changes.length > 0);
  const [paper] = await Promise.all([page.waitForEvent("popup"), click("fleetPrint")]);
  await paper.locator("section").first().waitFor();
  assert.equal(await paper.evaluate(() => document.adoptedStyleSheets.length), 1);
  if (fontData) await paper.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    const face = new FontFace("Microsoft YaHei", bytes);
    document.fonts.add(await face.load());
  }, fontData);
  await paper.evaluate(() => document.fonts.ready.then(() => true));
  await paper.pdf({ path: out + "revised.pdf", preferCSSPageSize: true, printBackground: true });
  await paper.close();
  await chapter("end");
  console.log("PASS: parking, walking, protected prefix, rebalancing, export and print.", changes.length);
  page.once("dialog", d => d.accept());
  await click("fleetRestart");
  await ready();
  await loc("fleetField").uncheck();
  await ready();
}
