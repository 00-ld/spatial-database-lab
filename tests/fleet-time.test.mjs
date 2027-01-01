import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork, positionAt } from "../frontend/routing.js";
import { recommendFleet } from "../frontend/fleet-time.js";

const read = (file) => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const network = buildNetwork(read("data/patrol.json"));
const node = (n) => "n-" + String(n).padStart(3, "0");
const fleet = [[15, 17], [1, 8], [24, 24], [8, 13]].map(([a, b], i) => ({
  id: "0" + (i + 1), start: node(a), end: node(b),
}));

// The captured SQL result retains every installation, including empty road lists.
const park = read("docs/evidence/area.json").targets;
const area = park.filter((t) => t.x >= 500 && t.x <= 700 && t.y >= 100 && t.y <= 220);

function check(targets, budgetSeconds, vehicles = fleet, blocked = new Set(), speed = 10) {
  const result = recommendFleet(network, vehicles, blocked, targets, { speed, budgetSeconds });
  const pending = new Map(targets.map((t) => [t.id, t]));
  const times = [];
  for (const route of result.routes) {
    const vehicle = vehicles.find((v) => v.id === route.id);
    let meters = 0, at = vehicle.start, service = 0;
    for (const key of route.legs.flatMap((leg) => leg.roads)) {
      const road = network.roads.get(key);
      assert(!blocked.has(key) && (road.from === at || road.to === at));
      at = road.to === at ? road.from : road.to;
      meters += road.lengthMeters;
    }
    assert.equal(at, vehicle.end);
    for (const visit of route.visits) {
      const t = pending.get(visit.id);
      assert(t && pending.delete(visit.id));
      assert.equal(visit.arrivalSeconds, Math.round(3.6 * visit.atMeters / speed) + service);
      const p = positionAt(route, visit.atMeters);
      assert(Math.abs(Math.hypot(p.x - t.x, p.y - t.y) - visit.meters) < 1e-6);
      assert.equal(visit.serviceSeconds, t.serviceSeconds);
      service += t.serviceSeconds;
      assert.equal(visit.finishSeconds, Math.round(3.6 * visit.atMeters / speed) + service);
    }
    assert.equal(route.serviceSeconds, service);
    assert.equal(route.drivingSeconds, Math.round(3.6 * meters / speed));
    assert.equal(route.finishSeconds, route.drivingSeconds + service);
    times.push(route.finishSeconds);
  }
  for (const item of result.unassigned) assert(item.reason && pending.delete(item.id));
  assert.equal(pending.size, 0);
  assert.equal(result.finishSeconds, Math.max(0, ...times));
  assert.equal(result.spreadSeconds, result.finishSeconds - Math.min(result.finishSeconds, ...times));
  assert.equal(result.onTime, times.length > 0 && !result.unassigned.length && result.finishSeconds <= budgetSeconds);
  return result;
}

test("56 sites: choose the smallest on-time fleet and compare all available subsets", () => {
  const plan = check(area, 3600);
  assert.equal(area.length, 56);
  assert.equal(plan.routes.reduce((s, r) => s + r.serviceSeconds, 0), 7260);
  assert.deepEqual(plan.options.map((o) => o.count), [1, 2, 3, 4]);
  assert.deepEqual(plan.options.map((o) => o.onTime), [false, false, true, true]);
  assert.deepEqual(plan.routes.map((r) => r.id), ["01", "02", "03"]);
  assert.equal(plan.finishSeconds, 3030);
  assert.equal(plan.spreadSeconds, 18);
  assert.deepEqual(check([...area].reverse(), 3600, [...fleet].reverse()), plan);
  assert.deepEqual(check(area, 4230).routes.map((r) => r.id), ["01", "03"]);
  assert.equal(check(area, 4229).routes.length, 3);
  assert.equal(check(area, 7904).routes.length, 1);
});

test("a long individual service changes the recommendation and the assignment", () => {
  const changed = area.map((t) => t.id === "EQ-001L" ? { ...t, serviceSeconds: 1800 } : t);
  const plan = check(changed, 3600);
  assert.equal(plan.routes.length, 4);
  assert(plan.onTime && plan.spreadSeconds < 60);
  assert(plan.routes.find((r) => r.visits.some((v) => v.id === "EQ-001L")).visits.length < 10);
  const late = check(changed, 3600, fleet.slice(0, 3));
  assert(!late.onTime);
  assert.equal(late.finishSeconds, Math.min(...late.options.map((o) => o.finishSeconds)));
});

test("large areas, blocked roads and empty requests never claim an incomplete plan met the deadline", () => {
  const areaPlan = check(park, 200000);
  assert.equal(areaPlan.unassigned.length, 215);
  assert(areaPlan.options.every((o) => !o.onTime && o.assigned === 847));
  assert(!areaPlan.onTime);
  const closed = new Set(["e-035"]);
  const partial = check(area, 50000, fleet, closed, 15);
  assert(partial.unassigned.length > 0 && partial.routes.length > 0 && !partial.onTime);
  const none = check(area, 50000, fleet, new Set(network.roads.keys()));
  assert(!none.routes.length && !none.options.length);
  assert.deepEqual(check([], 3600).options, []);
});

test("invalid work or timing inputs are rejected", () => {
  for (const serviceSeconds of [undefined, 0, -1, 0.5, 86401])
    assert.throws(() => check([{ ...area[0], serviceSeconds }], 3600));
  assert.throws(() => check(area, -1));
  assert.throws(() => check(area, 3600, fleet, new Set(), 0));
});
