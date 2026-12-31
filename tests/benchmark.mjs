// Point the first argument at a clean checkout of f15a0ab. Output CSV to stdout.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { planTask } from "../frontend/coverage-plans.js";

if (!process.argv[2]) throw new Error("Usage: node tests/benchmark.mjs <baseline-root>");
const baseline = (name) =>
  import(pathToFileURL(resolve(process.argv[2], "frontend", name)).href);
const { buildNetwork, planRoute } = await baseline("routing.js");
const { candidatePlans } = await baseline("coverage-plans.js");
const network = buildNetwork(
  JSON.parse(readFileSync(new URL("../data/patrol.json", import.meta.url))),
);
const cases = [
  [15, 3, 24, 23, 17],
  [1, 9, 19, 16, 8],
  [24, 23, 29, 33, 24],
  [8, 27, 24, 11, 13],
  [15, 3, 24, 23, 12, 22, 17],
  [15, 3, 24, 23, 12, 22, 8, 17],
  [1, 1],
  [1, 2],
].map((ids) => ids.map((n) => "n-" + String(n).padStart(3, "0")));
const closures = [[], ["e-002", "e-031"], ...Array.from(network.roads.keys(), (r) => [r])];
let count = 0;
for (const stops of cases) {
  for (const optimal of [false, true]) {
    for (const roads of closures) {
      const blocked = new Set(roads);
      const route = planRoute(network, stops, blocked, optimal);
      const alternate = route?.meters
        ? planRoute(network, stops, blocked, !optimal)
        : route;
      const plans = route?.meters
        ? candidatePlans(network, stops, blocked, optimal, route)
        : null;
      assert.deepEqual(planTask(network, stops, blocked, optimal), { route, alternate, plans });
      count++;
    }
  }
}
assert.equal(count, 768);
const stops = cases[0], blocked = new Set();
const before = () => {
  const route = planRoute(network, stops, blocked, true);
  return candidatePlans(network, stops, blocked, true, route);
};
const after = () => planTask(network, stops, blocked, true).plans;
function sample(fn) {
  const start = performance.now();
  for (let i = 0; i < 10; i++) fn();
  return (performance.now() - start) / 10;
}
const rows = [];
for (let round = 0; round < 75; round++) {
  const pair = round % 2 ? [sample(after), sample(before)].reverse()
                         : [sample(before), sample(after)];
  if (round >= 10) rows.push(pair);
}
const median = (i) => rows.map((r) => r[i]).sort((a, b) => a - b)[32];
const all = after();
const size = (plans) => new URLSearchParams({
  plans: JSON.stringify(plans), page: 2, scope: "missed", radius: 25,
}).toString().length;
console.error({ count, before_ms: median(0), after_ms: median(1),
  full_chars: size(all), compact_chars: size({ 0: all[0], "-1": all[-1] }) });
console.log("round,before_ms,after_ms");
rows.forEach((pair, i) => console.log([i + 1, ...pair].join(",")));
