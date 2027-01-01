import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork, positionAt } from "../frontend/routing.js";
import { planRequired } from "../frontend/required-route.js";
import { planFleet } from "../frontend/fleet-route.js";

const read = (file) =>
  JSON.parse(readFileSync(new URL("../data/" + file, import.meta.url), "utf8"));
const network = buildNetwork(read("patrol.json"));
const node = (n) => "n-" + String(n).padStart(3, "0");
const fleet = [[15, 17], [1, 8], [24, 24], [8, 13]].map(([a, b], i) => ({
  id: "0" + (i + 1), start: node(a), end: node(b),
}));

// Independent check against the raw installation coordinates and full polylines.
const sites = read("devices.geojson").features.flatMap((f) => {
  const [east, north] = f.geometry.coordinates;
  const x = east - 457447.93, y = 3854994.9 - north;
  if (x < 0 || x > 1000 || y < 0 || y > 540) return [];
  const roads = [];
  for (const edge of network.roads.values()) {
    let meters = Infinity;
    for (let i = 1; i < edge.points.length; i++) {
      const a = edge.points[i - 1], b = edge.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) /
        (dx * dx + dy * dy || 1)));
      meters = Math.min(meters, Math.hypot(x - a.x - t * dx, y - a.y - t * dy));
    }
    if (meters <= 100) roads.push({ road: Number(edge.id.slice(2)), meters });
  }
  return [{ id: f.properties.SensorID, x, y, roads }];
}).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

const within = (radius) => sites.map((t) => ({
  ...t, roads: t.roads.filter((r) => r.meters <= radius),
}));
const area = within(50).filter((t) => t.x >= 500 && t.x <= 700 && t.y >= 100 && t.y <= 220);
const sum = (routes) => routes.reduce((s, r) => s + r.meters, 0);

function verify(plan, devices, blocked = new Set()) {
  const todo = new Map(devices.map((t) => [t.id, t]));
  for (const r of plan.routes) {
    assert(r.visits.length);
    assert(fleet.some((v) => v.id === r.id && v.start === r.start && v.end === r.end));
    let current = r.start, length = 0;
    const roads = r.legs.flatMap((leg) => leg.roads);
    for (const key of roads) {
      const road = network.roads.get(key);
      assert(!blocked.has(key));
      assert(current === road.from || current === road.to);
      current = current === road.from ? road.to : road.from;
      length += road.lengthMeters;
    }
    assert.equal(current, r.end);
    assert(Math.abs(length - r.meters) < 1e-6);
    let prior = 0;
    for (const { id, atMeters, road, meters } of r.visits) {
      const t = todo.get(id);
      assert(t && todo.delete(id));
      assert(atMeters >= prior && atMeters <= length + 1e-6);
      prior = atMeters;
      const first = roads.map((s) => Number(s.slice(2)))
        .find((k) => t.roads.some((d) => d.road === k));
      assert.equal(first, road);
      const p = positionAt(r, atMeters);
      assert(Math.abs(Math.hypot(t.x - p.x, t.y - p.y) - meters) < 1e-6);
    }
  }
  for (const item of plan.unassigned) assert(item.reason && todo.delete(item.id));
  assert.equal(todo.size, 0);
}

test("56 installations: equal loads, fixed depots, shorter than ID round-robin", () => {
  assert.equal(area.length, 56);
  for (let count = 1; count <= 4; count++) {
    const cars = fleet.slice(0, count);
    const plan = planFleet(network, cars, new Set(), area);
    verify(plan, area);
    assert.equal(plan.unassigned.length, 0);
    assert.equal(plan.routes.length, count);
    assert(plan.routes.every((r) => r.exact));
    const loads = plan.routes.map((r) => r.visits.length);
    assert(Math.max(...loads) - Math.min(...loads) <= 1);
    const baseline = cars.map((v, i) => planFleet(network, [v], new Set(),
      area.filter((_, j) => j % count === i)).routes[0]);
    verify({ routes: baseline, unassigned: [] }, area);
    assert(baseline.every((r) => r.exact));
    const actual = Math.round(sum(plan.routes)), reference = Math.round(sum(baseline));
    if (count > 1) assert(actual < reference);
    console.log("Fleet", count, { loads, actual, reference });
    assert.deepEqual(planFleet(network, cars.reverse(), new Set(), [...area].reverse()), plan);
  }
});

test("whole park: every device is assigned once or explicitly identified as out of reach", () => {
  for (const [radius, assigned] of [[50, 847], [100, 1062]]) {
    const devices = within(radius);
    const plan = planFleet(network, fleet, new Set(), devices);
    assert.equal(devices.length, 1062);
    verify(plan, devices);
    assert.equal(plan.unassigned.length, 1062 - assigned);
    assert(plan.unassigned.every((item) => item.reason === "半径内无道路"));
    assert(plan.routes.some((r) => !r.exact));
    const loads = plan.routes.map((r) => r.visits.length);
    assert(Math.max(...loads) - Math.min(...loads) <= 1);
  }
});

test("closed roads, disconnected depots and devices with alternatives", () => {
  const targets = within(25).filter((t) => ["IR-TK-411", "TK-113H", "TK-113L"].includes(t.id));
  assert.equal(targets.length, 3);
  const blocked = new Set(["e-035", "e-003", "e-015", "e-016", "e-022"]);
  const plan = planFleet(network, fleet, blocked, targets);
  verify(plan, targets, blocked);
  assert.deepEqual(plan.unassigned, [{ id: "IR-TK-411", reason: "候选路段全部封闭" }]);
  assert(plan.routes.every((r) => r.id !== "01"));
  const stranded = planFleet(network, fleet.slice(0, 1), blocked, targets);
  assert.equal(stranded.routes.length, 0);
  assert.equal(stranded.unassigned.length, targets.length);
});

test("exact single-car routing agrees with the original device-state search", () => {
  const selected = area.slice(0, 8);
  const car = fleet[2];
  const plan = planFleet(network, [car], new Set(), selected);
  verify(plan, selected);
  const exact = planRequired(network, [car.start, car.end], new Set(), selected);
  assert(plan.routes[0].exact);
  assert(Math.abs(plan.routes[0].meters - exact.meters) < 1e-6);
  const only = planFleet(network, fleet, new Set(), [selected[0]]);
  verify(only, [selected[0]]);
  assert.equal(only.routes.length, 1);
});

test("invalid inputs cannot be dispatched; no devices produce no trips", () => {
  assert.deepEqual(planFleet(network, fleet, new Set(), []), { routes: [], unassigned: [] });
  assert.throws(() => planFleet(network, [], new Set(), area));
  assert.throws(() => planFleet(network, [fleet[0], fleet[0]], new Set(), area));
  assert.throws(() => planFleet(network, fleet, new Set(), [area[0], area[0]]));
  assert.throws(() => planFleet(network, fleet, new Set(["e-999"]), area));
  assert.throws(() => planFleet(network, fleet, new Set(),
    [{ ...area[0], roads: [{ road: 1, meters: -1 }] }]));
});
