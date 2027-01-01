import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork, planRoute, positionAt } from "../frontend/routing.js";
import { planRequired } from "../frontend/required-route.js";

const read = (file) =>
  JSON.parse(readFileSync(new URL("../data/" + file, import.meta.url), "utf8"));
const network = buildNetwork(read("patrol.json"));
const devices = read("devices.geojson").features;
const node = (n) => "n-" + String(n).padStart(3, "0");
const edge = (n) => "e-" + String(n).padStart(3, "0");
const stops = [15, 3, 24, 23, 17].map(node);
const roads = (route) => route.legs.flatMap((leg) => leg.roads);

// Independently derive road eligibility from the raw coordinates (no rounding).
function target(id, radius = 25) {
  const device = devices.find((f) => f.properties.SensorID === id);
  const [east, north] = device.geometry.coordinates;
  const x = east - 457447.93, y = 3854994.9 - north;
  const roads = [];
  for (const road of network.roads.values()) {
    let meters = Infinity;
    for (let i = 1; i < road.points.length; i++) {
      const a = road.points[i - 1], b = road.points[i];
      const dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      const t = Math.min(length, Math.max(0,
        ((x - a.x) * dx + (y - a.y) * dy) / length));
      meters = Math.min(meters, Math.hypot(
        x - a.x - t * dx / length, y - a.y - t * dy / length,
      ));
    }
    if (meters <= radius) roads.push({ road: Number(road.id.slice(2)), meters });
  }
  return { id, x, y, roads };
}

const example = ["IR-TK-411", "TK-513L", "TK-005L"].map((id) => target(id));

// Small-case oracle: all-pairs distances by Floyd-Warshall, then enumerate
// visit orders and both directions of each possible covering edge. A single
// traversal can discharge multiple requirements, including collocated devices.
function enumerate(stations, targets, blocked) {
  const nodes = Array.from(network.places.keys());
  const index = new Map(nodes.map((id, i) => [id, i]));
  const d = nodes.map((a) => nodes.map((b) => a === b ? 0 : Infinity));
  for (const road of network.roads.values()) {
    if (blocked.has(road.id)) continue;
    const a = index.get(road.from), b = index.get(road.to);
    d[a][b] = d[b][a] = Math.min(d[a][b], road.lengthMeters);
  }
  for (let k = 0; k < nodes.length; k++)
    for (let i = 0; i < nodes.length; i++)
      for (let j = 0; j < nodes.length; j++)
        d[i][j] = Math.min(d[i][j], d[i][k] + d[k][j]);
  const tasks = stations.slice(1, -1).map((id) =>
    [{ id, from: index.get(id), to: index.get(id), cost: 0 }]);
  for (const item of targets) {
    const options = [];
    for (const { road } of item.roads) {
      const id = edge(road);
      if (blocked.has(id)) continue;
      const e = network.roads.get(id);
      const a = index.get(e.from), b = index.get(e.to);
      options.push(
        { id, from: a, to: b, cost: e.lengthMeters },
        { id, from: b, to: a, cost: e.lengthMeters },
      );
    }
    if (!options.length) return Infinity;
    tasks.push(options);
  }
  let best = Infinity;
  function visit(at, left, cost) {
    if (cost >= best) return;
    if (!left.length) best = Math.min(best, cost + d[at][index.get(stations.at(-1))]);
    for (const options of left) {
      for (const event of options) {
        const pending = left.filter((group) => !group.some((e) => e.id === event.id));
        visit(event.to, pending, cost + d[at][event.from] + event.cost);
      }
    }
  }
  visit(index.get(stations[0]), tasks, 0);
  return best;
}

function verify(route, stations, targets, blocked) {
  assert.equal(route.order[0], stations[0]);
  assert.equal(route.order.at(-1), stations.at(-1));
  assert.deepEqual([...route.order].sort(), [...stations].sort());
  assert.equal(route.legs.length, stations.length - 1);
  let nodeId = stations[0], distance = 0;
  for (const leg of route.legs) {
    assert.equal(leg.from, nodeId);
    const start = distance;
    for (const id of leg.roads) {
      assert(!blocked.has(id));
      const e = network.roads.get(id);
      assert(e.from === nodeId || e.to === nodeId);
      nodeId = e.from === nodeId ? e.to : e.from;
      distance += e.lengthMeters;
    }
    assert.equal(nodeId, leg.to);
    assert(Math.abs(leg.meters - (distance - start)) < 1e-6);
    assert(Math.abs(leg.arrival - distance) < 1e-6);
  }
  assert(Math.abs(route.meters - distance) < 1e-6);
  assert.equal(route.visits.length, targets.length);
  for (const item of targets) {
    const first = roads(route).find((id) => item.roads.some((r) => edge(r.road) === id));
    const found = route.visits.find((v) => v.id === item.id);
    assert.equal(edge(found.road), first);
    const p = positionAt(route, found.atMeters);
    assert(Math.abs(Math.hypot(p.x - item.x, p.y - item.y) - found.meters) < 1e-6);
  }
}

test("three required devices retain the original stations and count the return trip", () => {
  const route = planRequired(network, stops, new Set(), example);
  verify(route, stops, example, new Set());
  assert.equal(route.meters, 1897);
  assert.deepEqual(route.visits.map((v) => v.id), ["TK-005L", "IR-TK-411", "TK-513L"]);
  assert.equal(roads(route).filter((id) => id === edge(2)).length, 2);
  assert.deepEqual(planRequired(network, stops, new Set(), [...example].reverse()), route);
});

test("independent exhaustive optimality check without closures and with every single road closed", () => {
  for (const closure of [null, ...network.roads.keys()]) {
    const blocked = new Set(closure ? [closure] : []);
    const expected = enumerate(stops, example, blocked);
    const route = planRequired(network, stops, blocked, example);
    if (!Number.isFinite(expected)) assert.equal(route, null);
    else {
      verify(route, stops, example, blocked);
      assert(Math.abs(route.meters - expected) < 1e-6, closure);
    }
  }
});

test("multiple eligible roads, shared coverage and a fixed loop endpoint", () => {
  const loop = [24, 23, 24].map(node);
  const tasks = ["TK-113H", "TK-113L", "TK-513L"].map((id) => target(id));
  assert(tasks[0].roads.length > 1);
  for (const blocked of [new Set(), new Set([edge(3)])]) {
    const route = planRequired(network, loop, blocked, tasks);
    verify(route, loop, tasks, blocked);
    assert(Math.abs(route.meters - enumerate(loop, tasks, blocked)) < 1e-6);
  }
});

test("visit positions follow the driving direction and full-precision eligibility", () => {
  const tasks = [
    { id: "first", x: 110, y: 39, roads: [{ road: 1, meters: 0.75 }] },
    { id: "second", x: 190, y: 39, roads: [{ road: 1, meters: 0.75 }] },
  ];
  const reverse = [node(2), node(1)];
  const route = planRequired(network, reverse, new Set(), tasks);
  verify(route, reverse, tasks, new Set());
  assert.deepEqual(route.visits.map((v) => v.id), ["second", "first"]);
  // R01 has two bends near node 02. Its actual length exceeds the X span.
  const road = network.roads.get(edge(1));
  for (const [i, x] of [190, 110].entries()) {
    const reversed = road.lengthMeters - (x - road.points[0].x);
    assert(Math.abs(route.visits[i].atMeters - reversed) < 1e-6);
  }
  assert.equal(planRequired(network, stops, new Set(), [target("TK-001L")]), null);
  assert.equal(planRequired(network, stops, new Set([edge(35)]), example), null);
  assert.equal(planRequired(network, stops, new Set([edge(2), edge(31)]), example), null);
});

test("the limit of eight devices and six intermediate stops is supported", () => {
  const tasks = [...example, ...["TK-022L", "TK-024L", "TK-045L", "TK-310L", "TK-290L"].map((id) => target(id))];
  const stations = [15, 3, 24, 23, 12, 22, 31, 17].map(node);
  const route = planRequired(network, stations, new Set(), tasks);
  verify(route, stations, tasks, new Set());
  assert.throws(() => planRequired(network, stations, new Set(), [...tasks, target("TK-113L")]));
  assert.throws(() => planRequired(network, stops, new Set(), [example[0], example[0]]));
  assert.throws(() => planRequired(network, stops, new Set(), [{ id: "bad", roads: [{ road: 99, meters: 0 }] }]));
  assert.deepEqual(planRequired(network, stops), { ...planRoute(network, stops, new Set(), true), visits: [] });
});
