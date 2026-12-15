import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildNetwork, planRoute, positionAt } from "../frontend/routing.js";

const graph = JSON.parse(
  readFileSync(new URL("../data/patrol.json", import.meta.url), "utf8"),
);
const network = buildNetwork(graph);
const stops = ["n-015", "n-003", "n-024", "n-023", "n-017"];
const plan = (closed = []) => planRoute(network, stops, new Set(closed), true);

test("patrol graph matches the registered raster and SQL distance total", () => {
  const map = readFileSync(new URL("../frontend/park.webp", import.meta.url));
  assert.equal(
    createHash("sha256").update(map).digest("hex"),
    graph.metadata.sourceImageSha256,
  );
  assert.equal(network.places.size, 34);
  assert.equal(network.roads.size, 46);
  assert.ok(
    Math.abs(
      graph.edges.reduce((s, e) => s + e.lengthMeters, 0) - 6623.042158,
    ) < 0.00001,
  );
});
test("routing preserves endpoints and improves the 01 patrol by 685 metres", () => {
  const route = plan();
  assert.equal(planRoute(network, stops).meters, 2388);
  assert.equal(route.meters, 1703);
  assert.deepEqual(route.order, ["n-015", "n-024", "n-003", "n-023", "n-017"]);
  assert.equal(route.originalMeters - route.meters, 685);
  assert.equal(route.legs.at(-1).arrival, route.meters);
});
test("closing a road reroutes both directions, isolating a stop returns no route", () => {
  const route = plan(["e-002"]);
  assert.ok(route.meters > 1703);
  assert.ok(!route.legs.flatMap((l) => l.roads).includes("e-002"));
  assert.equal(plan(["e-002", "e-031"]), null);
  assert.equal(
    planRoute(network, stops.toReversed(), new Set(["e-002"]), true).meters,
    route.meters,
  );
  assert.equal(plan().meters, 1703);
});
test("vehicle follows the reversed polyline, with clamped endpoints", () => {
  const route = planRoute(network, ["n-002", "n-001"]);
  const vertices = network.roads.get("e-001").points.toReversed();
  assert.deepEqual(
    route.points.map(({ x, y }) => ({ x, y })),
    vertices,
  );
  for (const value of [-5, 0, 8, route.meters, Infinity]) {
    const p = positionAt(route, value);
    assert.ok(Number.isFinite(p.angle));
    if (value !== 8)
      assert.equal(p.x, value <= 0 ? vertices[0].x : vertices.at(-1).x);
  }
  const middle = positionAt(route, 4);
  assert.equal(middle.x, 344.25);
  assert.equal(middle.y, 38.25);
});
test("loop, coincident endpoints and maximum of six intermediate stops", () => {
  const route = planRoute(
    network,
    ["n-024", "n-023", "n-029", "n-033", "n-024"],
    new Set(),
    true,
  );
  assert.equal(route.meters, 1173);
  assert.equal(route.order[0], route.order.at(-1));
  const zero = planRoute(network, ["n-024", "n-024"]);
  assert.equal(zero.meters, 0);
  assert.equal(positionAt(zero, 0).angle, 0);
  const ids = graph.nodes.slice(0, 8).map((n) => n.id);
  const result = planRoute(network, ids, new Set(), true);
  assert.equal(result.order.length, 8);
  assert.ok(result.meters <= result.originalMeters + 0.0001);
  assert.throws(() => planRoute(network, [...ids, ids[0]]));
});
test("invalid input or inconsistent geometry cannot produce a partial journey", () => {
  assert.throws(() => planRoute(network, ["n-001"]));
  assert.throws(() => planRoute(network, ["n-001", "unknown"]));
  assert.throws(() => plan(["unknown"]));
  const broken = structuredClone(graph);
  broken.edges[0].points[0].x += 1;
  assert.throws(() => buildNetwork(broken));
  const mismatch = structuredClone(graph);
  mismatch.edges[0].lengthMeters += 1;
  assert.throws(() => buildNetwork(mismatch));
});
