import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { buildNetwork, positionAt } from "../frontend/routing.js";
import { recommendFleet } from "../frontend/fleet-time.js";

const read = (file) => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const network = buildNetwork(read("data/patrol.json"));
const { vehicles } = read("docs/evidence/timed.json");
const area = read("docs/evidence/area.json").targets
  .filter(({ x, y }) => x >= 500 && x <= 700 && y >= 100 && y <= 220)
  .map((t) => t.id === "TK-499H" ? { ...t, serviceSeconds: 240 } : t);
const base = { speed: 10, budgetSeconds: 4500, parkingSeconds: 30, walkSpeed: 4.5 };
const run = (changes = {}, blocked = new Set()) =>
  recommendFleet(network, vehicles, blocked, area, { ...base, ...changes });
const task = (routes, delayed = "04", completed = 3, seconds = 900) => ({
  routes,
  progress: routes.map((r) => ({ id: r.id, completed, delaySeconds: r.id === delayed ? seconds : 0 })),
});

// Recompute round trips from device coordinates and the driven polyline,
// without consulting precomputed distance, walking or parking fields.
function audit(plan, settings = base) {
  const pending = new Map(area.map((t) => [t.id, t]));
  const finishes = [];
  for (const r of plan.routes) {
    let work = 0, walking = 0, meters = 0;
    for (const [i, v] of r.visits.entries()) {
      const t = pending.get(v.id);
      assert(t && pending.delete(t.id));
      assert(t.roads.some((entry) => entry.road === v.road));
      assert(v.atMeters >= meters && v.atMeters <= r.meters + 1e-7);
      meters = v.atMeters;
      const at = positionAt(r, meters);
      const distance = Math.hypot(t.x - at.x, t.y - at.y);
      assert(Math.abs(distance - v.meters) < 1e-6);
      const seconds = settings.walkSpeed ? Math.round(distance * 2 * 3.6 / settings.walkSpeed) : 0;
      assert.equal(v.walkingSeconds, seconds);
      assert.equal(v.parkingSeconds, settings.parkingSeconds);
      assert.equal(v.completed, i < r.completed);
      assert.equal(v.arrivalSeconds, Math.round(meters * 3.6 / settings.speed) + work +
        i * settings.parkingSeconds + walking + v.delaySeconds);
      assert.equal(v.finishSeconds, v.arrivalSeconds + settings.parkingSeconds + seconds + t.serviceSeconds);
      work += t.serviceSeconds;
      walking += seconds;
    }
    assert.equal(r.serviceSeconds, work);
    assert.equal(r.walkingSeconds, walking);
    assert.equal(r.parkingSeconds, r.visits.length * settings.parkingSeconds);
    assert.equal(r.finishSeconds, Math.round(r.meters * 3.6 / settings.speed) + work +
      r.parkingSeconds + walking + r.delaySeconds);
    finishes.push(r.finishSeconds);
  }
  for (const item of plan.unassigned) assert(pending.delete(item.id));
  assert.equal(pending.size, 0);
  assert.equal(plan.finishSeconds, Math.max(...finishes));
  assert.equal(plan.spreadSeconds, plan.finishSeconds - Math.min(...finishes));
  assert.equal(plan.onTime, !plan.unassigned.length && plan.finishSeconds <= settings.budgetSeconds);
}

test("parking and return walks affect vehicle selection and each timed stop", () => {
  const direct = run({ parkingSeconds: 0, walkSpeed: 0 });
  const plan = run();
  assert.equal(direct.routes.length, 2);
  assert.equal(plan.routes.length, 4);
  assert(plan.onTime);
  audit(plan);
  audit(run({ walkSpeed: 0 }), { ...base, walkSpeed: 0 });
  const closed = run({}, new Set(["e-035"]));
  assert(closed.unassigned.length > 0 && !closed.onTime);
  audit(closed);
});

test("late driver hands off future stops, preserving completed work and roads across updates", () => {
  const original = run();
  const live = task(original.routes);
  const snapshot = structuredClone(live);
  const plan = run({ live });
  assert.deepEqual(live, snapshot);
  audit(plan);
  assert(plan.previousFinishSeconds > base.budgetSeconds && plan.onTime);
  assert(plan.transfers.length > 0);
  assert(plan.finishSeconds < plan.previousFinishSeconds);
  for (const r of plan.routes) {
    const prev = original.routes.find((s) => s.id === r.id);
    assert.deepEqual(r.legs, prev.legs);
    assert.deepEqual(r.points, prev.points);
    assert.equal(r.completed, 3);
    assert.deepEqual(r.visits.slice(0, 3), prev.visits.slice(0, 3).map((v) => ({ ...v, completed: true })));
    for (const v of r.visits) {
      const old = original.routes.find((s) => s.visits.some((stop) => stop.id === v.id));
      const transfer = plan.transfers.find((t) => t.id === v.id);
      if (old.id === r.id) assert.equal(transfer, undefined);
      else assert.deepEqual(transfer, { id: v.id, from: old.id, to: r.id });
    }
  }
  const next = run({ live: task(plan.routes, "04", 5, 1500) });
  audit(next);
  for (const [i, r] of next.routes.entries()) {
    assert.deepEqual(r.visits.slice(0, 5), plan.routes[i].visits.slice(0, 5).map((v) => ({ ...v, completed: true })));
  }
  const done = task(next.routes, "04", 0, 1500);
  done.progress.forEach((p, i) => { p.completed = next.routes[i].visits.length; });
  const final = run({ live: done });
  assert.deepEqual(final.transfers, []);
  assert.equal(next.finishSeconds, final.finishSeconds);
  audit(final);
});

test("a device cannot be handed to a driver who already passed its only available stop", () => {
  const tiny = buildNetwork({
    nodes: [{ id: "a", x: 0, y: 0 }, { id: "b", x: 100, y: 0 }],
    edges: [{ id: "e-001", from: "a", to: "b", lengthMeters: 100, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
  });
  const cars = ["01", "02"].map((id) => ({ id, start: "a", end: "b" }));
  const targets = [10, 20, 70, 80].map((x, i) => ({
    id: String(i), x, y: 0, roads: [{ road: 1, meters: 0 }], serviceSeconds: 120,
  }));
  const settings = { ...base, budgetSeconds: 360 };
  const { routes } = recommendFleet(tiny, cars, new Set(), targets, settings);
  assert.equal(routes.length, 2);
  const live = task(routes, "01", 0);
  // Driver 02 has passed both of driver 01's stops.
  routes[0].visits = routes.flatMap((r) => r.visits).sort((a, b) => a.atMeters - b.atMeters);
  routes[1].visits = routes[0].visits.splice(2);
  live.progress[1].completed = 1;
  const plan = recommendFleet(tiny, cars, new Set(), targets, { ...settings, live });
  assert.deepEqual(plan.transfers, []);
  assert.equal(plan.finishSeconds, plan.previousFinishSeconds);
});

test("stale plans, duplicate jobs, negative delays and retrograde counters are rejected", () => {
  const plan = run({ live: task(run().routes) });
  for (const change of [
    { walkSpeed: -1 }, { walkSpeed: Infinity }, { parkingSeconds: 0.5 }, { parkingSeconds: -1 },
    { live: task(plan.routes, "04", 2) }, { live: task(plan.routes, "04", 3, -1) },
    { live: task(plan.routes, "04", 3, 300) }, { live: task(plan.routes, "04", 100) },
  ]) assert.throws(() => run(change));
  const stale = task(structuredClone(plan.routes));
  stale.routes[0].visits[0] = stale.routes[1].visits[0];
  assert.throws(() => run({ live: stale }));
  assert.throws(() => run({ live: task(plan.routes) }, new Set(["e-035"])));
});
