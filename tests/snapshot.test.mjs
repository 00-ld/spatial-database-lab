import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSnapshot } from "../frontend/snapshot.js";
import { createSpatialReader } from "../frontend/portal-spatial.js";
import { buildNetwork } from "../frontend/routing.js";
import { planTask } from "../frontend/coverage-plans.js";
const read = (name) => JSON.parse(readFileSync(new URL("../data/" + name, import.meta.url), "utf8"));
const roads = read("patrol.json"),
  features = read("devices.geojson").features,
  frames = read("flow.json");
const snapshot = createSnapshot(roads, features, frames);
test("sample mode: coverage, pagination, recommendation and midnight rollover", () => {
  const stops = ["n-015", "n-003", "n-024", "n-023", "n-017"];
  const { plans, route } = planTask(buildNetwork(roads), stops, new Set(), true);
  const query = (page) =>
    snapshot.coverage({ plans: JSON.stringify(plans), radius: 25, page, scope: "only" });
  const a = query(1),
    b = query(2);
  assert.deepEqual([a.covered, a.alternate, a.lost, a.outside], [100, 164, 79, 10]);
  assert.equal(new Set([...a.devices, ...b.devices].map((d) => d.id)).size, 15);
  assert.deepEqual(query(3).devices, []);
  assert.equal(a.suggestion.stop, 12);
  assert.throws(() => query(0), /页码/);
  const legs = JSON.stringify(route.legs.map((l) => l.roads.map((id) => Number(id.slice(2)))));
  const times = snapshot.schedule({ legs, speed: 10, dwell: 2, departure: "2026-12-16T23:50" });
  assert.equal(times.at(-1).arrival, "2026-12-17 00:06:13");
});
test("sample mode: full frame, slice, sphere, empty neighborhood and invalid inputs", () => {
  assert.equal(snapshot.flow(0).points.length, 728);
  assert.equal(snapshot.flow(9, 20).points.filter((p) => Math.hypot(p.u, p.v, p.w) > 0).length, 124);
  const r = snapshot.scene(9, 638, 50);
  assert.equal(r.planarCount, 13);
  assert.equal(r.nearby.length, 8);
  assert.equal(r.nearby[0].id, "TK-070L");
  assert.equal(r.nearby[0].distance.toFixed(2), "36.27");
  assert.deepEqual(snapshot.scene(9, 638, 20).nearby, []);
  assert.throws(() => snapshot.flow(10), /帧号/);
  assert.throws(() => snapshot.scene(9, 729, 50), /采样点/);
  assert.throws(() => createSnapshot(roads, [], frames), /不完整/);
});
test("blocked spatial service: use authenticated samples, then live results after recovery", async () => {
  let online = false;
  const notices = [];
  const spatial = createSpatialReader(
    "test-session",
    () => {},
    (isSample) => notices.push(isSample),
    async (path, init) => {
      if (path === "./spatial/patrol.json") {
        assert.equal(init.headers.token, undefined);
        return Response.json(roads);
      }
      assert.equal(init.headers.token, "test-session");
      if (path === "/api/samples/devices") return Response.json({ features });
      if (path === "/api/samples/flow") return Response.json(frames);
      if (!online) throw new TypeError("offline");
      return Response.json({ source: "database" });
    },
  );
  assert.equal((await spatial.roads()).nodes.length, 34);
  const readScene = () => spatial.read("/api/scene", undefined, (s) => s.scene(9, 638, 50));
  assert.equal((await readScene()).nearby.length, 8);
  online = true;
  assert.deepEqual(await readScene(), { source: "database" });
  assert.deepEqual(notices, [true, false]);
});
test("authentication failures, invalid requests and cancellations never use a snapshot", async () => {
  for (const status of [400, 401, 403]) {
    let requests = 0;
    const spatial = createSpatialReader(
      "test-session",
      (response) => {
        if (response.status === 401) throw Error("登录已失效");
      },
      () => assert.fail("snapshot used"),
      async () => {
        requests++;
        return new Response(null, { status });
      },
    );
    await assert.rejects(spatial.read("/api/scene"), status === 401 ? /登录已失效/ : /空间查询失败/);
    await assert.rejects(spatial.read("/api/flow", AbortSignal.abort()), { name: "AbortError" });
    assert.equal(requests, 1);
  }
});
test("incomplete file is rejected and a retry reloads the graph", async () => {
  let tries = 0;
  const service = createSpatialReader(
    "",
    () => {},
    () => {},
    async () => (++tries === 1 ? new Response("bad") : Response.json(roads)),
  );
  await assert.rejects(service.roads(), /缺少园区数据/);
  assert.equal((await service.roads()).edges.length, 46);
});
