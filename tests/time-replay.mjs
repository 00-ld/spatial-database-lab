// Re-evaluate the archived authenticated browser run using SQL Server's own
// service durations and candidate roads. Compare identical vehicles and depots.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork } from "../frontend/routing.js";
import { planFleet } from "../frontend/fleet-route.js";
import { recommendFleet } from "../frontend/fleet-time.js";

const read = (file) => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const network = buildNetwork(read("data/patrol.json"));
const board = read("docs/evidence/timed.json");
const { xmin, xmax, ymin, ymax } = board.bounds;
const zone = read("docs/evidence/area.json").targets.filter(({ x,y }) =>
  x >= xmin && x <= xmax && y >= ymin && y <= ymax);
const speed = board.speedKmh, blocked = new Set(board.blocked);
const plan = recommendFleet(network, board.vehicles, blocked, zone, {
  speed, budgetSeconds: board.timing.budgetSeconds,
});
assert.deepEqual(plan.options, board.timing.options);
assert.equal(zone.length, 56);
assert.equal(plan.unassigned.length, 0);
for (const [i, r] of plan.routes.entries()) {
  const recorded = board.routes[i];
  assert.equal(r.id, recorded.id);
  assert.deepEqual(r.legs, recorded.legs);
  assert.deepEqual(r.visits, recorded.visits.map(({ kind, x, y, ...v }) => v));
}
const cars = board.vehicles.filter((v) => plan.routes.some((r) => r.id === v.id));
const baseline = planFleet(network, cars, blocked, zone);
const times = new Map(zone.map((t) => [t.id, t.serviceSeconds]));
function summarize(routes) {
  const assignments = routes.map((r) => {
    const service = r.visits.reduce((s, t) => s + times.get(t.id), 0);
    const travel = Math.round(3.6 * r.meters / speed);
    return { id: r.id, devices: r.visits.length, meters: r.meters, service, travel, finish: service + travel };
  });
  const last = assignments.map((a) => a.finish);
  return { assignments, finishSeconds: Math.max(...last), spreadSeconds: Math.max(...last) - Math.min(...last) };
}
console.log(JSON.stringify({ byCount: summarize(baseline.routes), byTime: summarize(plan.routes) }, null, 2));
