import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildNetwork, createRoutePlanner, planRoute } from "../frontend/routing.js";
import { planTask } from "../frontend/coverage-plans.js";
import { coverageCounts, coverageReader } from "../frontend/coverage.js";

const graph = JSON.parse(
  readFileSync(new URL("../data/patrol.json", import.meta.url), "utf8"),
);
const network = buildNetwork(graph);
const stops = ["n-015", "n-003", "n-024", "n-023", "n-017"];

test("planning snapshots isolate closures, reversed trips and ordered road lists", () => {
  const blocked = new Set(["e-002"]);
  const plan = createRoutePlanner(network, blocked);
  const detour = plan(stops, true);
  blocked.clear();
  assert.deepEqual(plan(stops, true), detour);
  assert.equal(plan(stops.toReversed(), true).meters, detour.meters);
  assert.equal(planTask(network, stops, blocked, true).route.meters, 1703);
  assert.ok(detour.meters > 1703);
  assert.throws(() => createRoutePlanner(network, new Set(["e-099"])));
});

test("batch reuses path trees without changing any candidate or alternate order", () => {
  for (const blocked of [new Set(), new Set(["e-002"])]) {
    for (const optimal of [false, true]) {
      const { route, alternate, plans } = planTask(network, stops, blocked, optimal);
      assert.deepEqual(route, planRoute(network, stops, blocked, optimal));
      assert.deepEqual(alternate, planRoute(network, stops, blocked, !optimal));
      for (const [key, roads] of Object.entries(plans)) {
        const trial = [...stops];
        if (+key > 0) trial.splice(-1, 0, "n-" + key.padStart(3, "0"));
        const expected = planRoute(network, trial, blocked, +key === -1 ? !optimal : optimal);
        assert.deepEqual(roads, expected.legs.flatMap((leg) =>
          leg.roads.map((road) => Number(road.slice(2))),
        ));
      }
    }
  }
  const closed = new Set(["e-002", "e-031"]);
  assert.equal(planTask(network, stops, closed, true).plans, null);
  assert.equal(planTask(network, ["n-003", "n-003"], new Set(), true).plans, null);
});

test("current-only and other-only swap while intersection stays the same", () => {
  const counts = (covered, alternate, lost) =>
    coverageCounts({ total: 1062, covered, alternate, lost });
  assert.deepEqual(counts(100, 164, 79),
    { covered: 100, missed: 962, shared: 85, only: 15, lost: 79 });
  assert.deepEqual(counts(164, 100, 15),
    { covered: 164, missed: 898, shared: 85, only: 79, lost: 15 });
  assert.equal(counts(0, 0, 0).shared, 0);
  assert.equal(counts(31, 31, 0).only, 0);
});

test("page requests keep authentication and reuse only the same task/radius suggestion", async () => {
  const { plans } = planTask(network, stops, new Set(), true);
  const sent = [];
  const query = async ({ radius, plans, page }) => {
    const ids = Object.keys(JSON.parse(plans));
    sent.push(ids.length);
    return { page, suggestion: ids.length > 2 && radius === "25" ? { stop: 12 } : undefined };
  };
  const read = coverageReader(plans, query);
  const signal = new AbortController().signal;
  const page = (radius, page, scope) => read({ radius, page, scope }, signal);
  assert.equal((await page("25", "1", "missed")).suggestion.stop, 12);
  const next = await page("25", "2", "shared");
  assert.equal(next.page, "2");
  assert.equal(next.suggestion.stop, 12);
  assert.equal((await page("10", "1", "only")).suggestion, undefined);
  assert.equal((await page("10", "2", "only")).suggestion, undefined);
  assert.equal((await page("25", "1", "lost")).suggestion.stop, 12);
  await coverageReader(plans, query)({ radius: "25" }, signal);
  assert.deepEqual(sent, [31, 2, 31, 2, 2, 31]);
});

test("failed or cancelled requests cannot seed a later recommendation", async () => {
  const { plans } = planTask(network, stops, new Set(), true);
  const params = { radius: "25", scope: "shared", page: "1" };
  const signal = new AbortController().signal;
  const seen = [];
  const read = coverageReader(plans, async ({ plans }) => {
    seen.push(Object.keys(JSON.parse(plans)).length);
    if (seen.length === 1) throw new Error("unavailable");
    return { suggestion: { stop: seen.length } };
  });
  await assert.rejects(read(params, signal), /unavailable/);
  await assert.rejects(read(params, AbortSignal.abort()), { name: "AbortError" });
  assert.equal((await read(params, signal)).suggestion.stop, 3);
  assert.deepEqual(seen, [31, 31, 31]);
});
