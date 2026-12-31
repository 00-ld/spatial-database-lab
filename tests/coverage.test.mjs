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
// Use the source geometry independently of SQL Server's STDistance and STLength.
test("geometry, coverage sets and late detail lookups agree across all four radii", () => {
  const models = new Set(
    read("../data/models.geojson").features.map((f) => f.properties.name),
  );
  const devices = read("../data/devices.geojson").features
    .map(({ geometry, properties }) => {
      const [east, north] = geometry.coordinates;
      const { SensorID: id, SensorModel: kind, ModelName: model } = properties;
      return {
        id, kind, model: models.has(model) ? model : null,
        x: east - 457447.93, y: 3854994.9 - north,
      };
    })
    .filter(({ x, y }) => x >= 0 && x <= 1000 && y >= 0 && y <= 540);
  const sites = new Map(devices.map((d) => [d.id, d]));
  assert.equal(sites.size, 1062);
  const byRoad = new Map();
  const lengths = new Map();
  for (const road of network.roads.values()) {
    const distances = new Float64Array(devices.length).fill(Infinity);
    const number = Number(road.id.slice(2));
    let length = 0;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const segment = Math.hypot(dx, dy);
      if (!segment) continue;
      length += segment;
      devices.forEach(({ x, y }, index) => {
        const t = Math.max(
          0,
          Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)),
        );
        distances[index] = Math.min(
          distances[index], Math.hypot(x - a.x - t * dx, y - a.y - t * dy),
        );
      });
    }
    byRoad.set(number, distances);
    lengths.set(number, length);
  }
  const plans = candidates();
  const meters = (roads) => roads.reduce((sum, id) => sum + lengths.get(id), 0);
  assert.equal(Math.round(meters([13, 23, 23, 13])), 1036);
  assert.equal(Object.values(plans).flat().length, 384);
  const nearest = (roads) => devices.map((_, i) =>
    Math.min(...roads.map((r) => byRoad.get(r)[i])),
  );
  const alternate = nearest(plans[-1]);
  const expected = [
    [10, 31, 42, 27, 4, 15],
    [25, 100, 164, 85, 15, 79],
    [50, 277, 347, 234, 43, 113],
    [100, 624, 720, 573, 51, 147],
  ];
  const order = (a, b) => a.distance - b.distance || a.id.localeCompare(b.id);
  const join = (row) => ({ ...sites.get(row.id), ...row });
  let pages = 0;
  const covered25 = {};
  for (const [plan, roads] of Object.entries(plans)) {
    const distances = nearest(roads);
    const compact = devices.map(({ id }, i) => ({
      id, distance: distances[i], other: alternate[i],
    }));
    const full = compact.map(join).sort(order);
    for (const [radius, ...counts] of expected) {
      const filters = [
        (r) => r.distance <= radius,
        (r) => r.distance > radius,
        (r) => r.distance <= radius && r.other <= radius,
        (r) => r.distance <= radius && r.other > radius,
        (r) => r.distance > radius && r.other <= radius,
      ];
      const [covered, , shared, only, lost] = filters.map((filter) => {
        const before = full.filter(filter);
        const after = compact.filter(filter).sort(order);
        assert.equal(before.length, after.length);
        for (let i = 0; i < before.length; i += 8) {
          assert.deepEqual(before.slice(i, i + 8), after.slice(i, i + 8).map(join));
          pages++;
        }
        return before.length;
      });
      if (plan === "0")
        assert.deepEqual([covered, shared + lost, shared, only, lost], counts);
      if (radius === 25) covered25[plan] = covered;
    }
  }
  assert.equal(pages, 22272);
  assert.equal(covered25[12], 168);
  assert.equal(Math.max(...Object.values(covered25)), 168);
});
