import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork, planRoute } from "../frontend/routing.js";
import { candidatePlans } from "../frontend/coverage-plans.js";

const read = (name) =>
  JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const network = buildNetwork(read("../data/patrol.json"));
const stops = ["n-015", "n-003", "n-024", "n-023", "n-017"];
function candidates(ids = stops, blocked = new Set(), optimal = true) {
  return candidatePlans(
    network,
    ids,
    blocked,
    optimal,
    planRoute(network, ids, blocked, optimal),
  );
}
test("SQL candidates match actual routes, including applying the recommended stop", () => {
  const plans = candidates();
  assert.equal(Object.keys(plans).length, 31);
  assert.deepEqual(plans[0], [13, 23, 24, 33, 32, 31, 2, 3, 39, 22]);
  assert.deepEqual(plans[-1], candidates(stops, new Set(), false)[0]);
  assert.deepEqual(
    plans[12],
    candidates([...stops.slice(0, -1), "n-012", stops.at(-1)])[0],
  );
  assert.equal(plans[15], undefined);
});
test("closures and six-task capacity also apply to suggested routes", () => {
  const plans = candidates(stops, new Set(["e-002"]));
  assert.ok(Object.values(plans).every((roads) => !roads.includes(2)));
  assert.equal(
    Object.keys(candidates([...stops, "n-010", "n-011", "n-012"])).length,
    2,
  );
});
test("independent planar calculation confirms SQL device differences and recommendation", () => {
  const devices = read("../data/devices.geojson")
    .features.map((f) => {
      const [x, y] = f.geometry.coordinates;
      return [x - 457447.93, 3854994.9 - y];
    })
    .filter(([x, y]) => x >= 0 && x <= 1000 && y >= 0 && y <= 540);
  assert.equal(devices.length, 1062);
  const byRoad = new Map();
  for (const road of network.roads.values()) {
    const covered = new Set();
    devices.forEach(([x, y], id) => {
      for (let i = 1; i < road.points.length; i++) {
        const a = road.points[i - 1],
          b = road.points[i],
          dx = b.x - a.x,
          dy = b.y - a.y;
        const t = Math.max(
          0,
          Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)),
        );
        if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= 25)
          covered.add(id);
      }
    });
    byRoad.set(Number(road.id.slice(2)), covered);
  }
  const plans = candidates();
  const hits = (id) =>
    new Set(plans[id].flatMap((road) => [...byRoad.get(road)]));
  assert.equal(hits(0).size, 100);
  assert.equal(hits(-1).size, 164);
  const baseline = hits(0);
  assert.equal([...hits(-1)].filter((id) => !baseline.has(id)).length, 79);
  assert.equal(hits(12).size, 168);
  assert.equal(Math.max(...Object.keys(plans).map((id) => hits(id).size)), 168);
});
