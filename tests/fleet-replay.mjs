// Reproduce the dispatch comparison from captured SQL results, not synthesized points.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork } from "../frontend/routing.js";
import { planFleet } from "../frontend/fleet-route.js";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const network = buildNetwork(read("../data/patrol.json"));
const { targets } = read("../docs/evidence/area.json");
const dispatch = read("../docs/evidence/dispatch.json");
const zone = targets.filter(({ x, y }) => x >= 500 && x <= 700 && y >= 100 && y <= 220);
zone.sort((a, b) => a.id.localeCompare(b.id, "en"));
assert.equal(zone.length, 56);
assert.equal(dispatch.radiusMeters, 50);
assert.equal(dispatch.total, zone.length);
assert.equal(dispatch.vehicles.length, 4);
const result = {};
for (const [i, key] of ["one", "two", "three", "four"].entries()) {
  const cars = dispatch.vehicles.slice(0, i + 1);
  const solve = (vehicles, list) => {
    const plan = planFleet(network, vehicles, new Set(), list);
    assert.deepEqual(plan.unassigned, []);
    assert(plan.routes.every((r) => r.exact));
    return plan.routes;
  };
  const reference = cars.map((v, j) => solve([v], zone.filter((_, k) => k % cars.length === j))[0]);
  const routes = solve(cars, zone);
  if (key === "four") {
    assert.equal(dispatch.routes.length, 4);
    for (const [j, route] of routes.entries()) {
      const actual = dispatch.routes[j];
      assert.equal(actual.id, route.id);
      assert.deepEqual(actual.legs, route.legs);
      assert.deepEqual(actual.visits.map((v) => v.id), route.visits.map((v) => v.id));
    }
  }
  result[key] = {
    counts: routes.map((r) => r.visits.length),
    baseline: reference.map((r) => r.meters),
    optimized: routes.map((r) => r.meters),
  };
}
console.log(JSON.stringify(result, null, 2));
