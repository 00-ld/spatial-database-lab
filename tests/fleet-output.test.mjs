import { test } from "node:test";
import assert from "node:assert/strict";
import { manifest } from "../frontend/fleet-output.js";

const target = { id: "A", x: 10, y: 5, roads: [{ road: 1, meters: 5 }] };
const visit = { id: "A", road: 1, meters: 5, atMeters: 10 };
const route = { id: "01", meters: 200, legs: [{ roads: ["e-001"] }], visits: [visit] };
const sample = {
  ids: ["A", "B"], radius: 25, speed: 10, vehicles: [{ id: "01" }],
  targets: [target], blocked: new Set(), routes: [route],
  unassigned: [{ id: "B", reason: "未找到编号或位于底图外" }],
};

test("fleet export retains missing IDs, locations and driving time", () => {
  const data = manifest(sample);
  assert.equal(data.complete, false);
  assert.equal(data.assigned, 1);
  assert.equal(data.total, 2);
  assert.equal(data.routes[0].visits[0].x, 10);
  assert.equal(data.routes[0].drivingSeconds, 72);
  assert.deepEqual(data.unassigned, sample.unassigned);
});

test("fleet export rejects duplicate, missing, blocked and out-of-radius work", () => {
  for (const changes of [
    { routes: [route, route] }, { unassigned: [] },
    { blocked: new Set(["e-001"]) }, { radius: 4 },
    { routes: [{ ...route, legs: [{ roads: ["e-002"] }] }] },
  ]) assert.throws(() => manifest({ ...sample, ...changes }));
});

test("timed manifests include final travel and never accept stale work or a false deadline", () => {
  const timed = {
    ...sample, ids: ["A"], unassigned: [],
    targets: [{ ...target, serviceSeconds: 120 }],
    routes: [{ ...route, drivingSeconds: 72, serviceSeconds: 120, finishSeconds: 192,
      visits: [{ ...visit, serviceSeconds: 120, arrivalSeconds: 4, finishSeconds: 124 }] }],
    timing: { departure: "2027-01-01T23:59", deadline: "2027-01-02T00:03",
      budgetSeconds: 240, onTime: true, finishSeconds: 192, spreadSeconds: 0 },
  };
  assert.equal(manifest(timed).timing.finishSeconds, 192);
  assert.throws(() => manifest({ ...timed, targets: [{ ...target, serviceSeconds: 60 }] }));
  assert.throws(() => manifest({ ...timed, timing: { ...timed.timing, finishSeconds: 124 } }));
  assert.throws(() => manifest({ ...timed, timing: { ...timed.timing, onTime: false } }));
});
