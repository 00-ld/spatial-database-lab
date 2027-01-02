import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { buildOrder } from "../personnel/src/main/resources/static/staff/desk.js";

const plan = JSON.parse(readFileSync(new URL("../docs/evidence/revised.json", import.meta.url), "utf8"));

test("revised assignments preserve completed visits and each vehicle's roads", () => {
  const order = buildOrder(plan, "id", "巡检");
  assert.equal(order.visits.length, 56);
  assert.equal(new Set(order.visits.map((v) => v.device)).size, 56);
  assert.equal(order.visits.filter((v) => v.completed).length, 12);
  for (const visit of order.visits) assert(order.roads[visit.vehicle].includes(visit.road));
});

test("refuse empty, incomplete and truncated manifests", () => {
  for (const changes of [{ assigned: 0, total: 0 }, { complete: false }, { routes: [] }])
    assert.throws(() => buildOrder({ ...plan, ...changes }, "id", "巡检"));
});
