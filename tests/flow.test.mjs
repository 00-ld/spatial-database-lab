import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { projectPoint } from "../frontend/app.js";

const points = JSON.parse(
  readFileSync(new URL("../data/flow.json", import.meta.url), "utf8"),
);
test("grid retains every unique XYZ, 10 complete vectors and source IDs", () => {
  assert.equal(new Set(points.map((p) => p.id)).size, 728);
  assert.equal(new Set(points.map((p) => [p.x, p.y, p.z].join(","))).size, 728);
  for (const p of points) {
    assert.equal(p.frames.length, 10);
    for (const frame of p.frames) {
      assert.equal(frame.length, 3);
      assert.ok(frame.every(Number.isFinite));
    }
  }
  for (const z of [13, 20, 30, 44])
    assert.equal(points.filter((p) => p.z === z).length, 182);
});
test("same XY is a vertical column in 3D and a single location on north-up slices", () => {
  const base = points[0],
    column = points
      .filter((p) => p.x === base.x && p.y === base.y)
      .sort((a, b) => a.z - b.z);
  assert.equal(column.length, 4);
  for (const angle of [0, Math.PI / 3, -Math.PI]) {
    const screen = column.map((p) => projectPoint(p, angle, false));
    assert.ok(
      screen.every(
        (p, i) => p.x === screen[0].x && (!i || p.y < screen[i - 1].y),
      ),
    );
    assert.deepEqual(
      projectPoint(column[3], angle, true),
      projectPoint(base, 0, true),
    );
  }
  assert.ok(
    projectPoint({ ...base, y: base.y + 20 }, 0, true).y <
      projectPoint(base, 0, true).y,
  );
});
test("closed XYZ windows include their boundary points and exclude the gap", () => {
  assert.equal(
    points.filter(
      (p) =>
        p.z === 20 &&
        p.x >= 458017.93 &&
        p.x <= 458057.93 &&
        p.y >= 3854564.9 &&
        p.y <= 3854604.9,
    ).length,
    9,
  );
  assert.equal(
    points.filter(
      (p) =>
        p.z >= 20 &&
        p.z <= 30 &&
        p.x >= 457977.93 &&
        p.x <= 458097.93 &&
        p.y >= 3854524.9 &&
        p.y <= 3854644.9,
    ).length,
    98,
  );
  assert.equal(points.filter((p) => p.z > 20 && p.z < 30).length, 0);
});

test("layer statistics use the requested frame and its actual velocity vectors", async () => {
  const { summarizeFlow, validateFrame } = await import("../frontend/app.js");
  const frame = (index) => ({
    frame: index,
    points: points.map(({ id, x, y, z, frames }) => {
      const [u, v, w] = frames[index];
      return { id, x, y, z, u, v, w };
    }),
  });
  const last = frame(9);
  const layer = validateFrame(last, 9).filter((p) => p.z === 20);
  const stats = summarizeFlow(layer);
  assert.equal(stats.moving, 124);
  assert.equal(stats.peak.toFixed(4), "2.4236");
  assert.deepEqual(summarizeFlow(validateFrame(frame(0), 0)), {
    peak: 0, moving: 0, mean: 0,
  });
  assert.throws(() => validateFrame(last, 8));
  last.points[1] = last.points[0];
  assert.throws(() => validateFrame(last, 9));
  const broken = frame(1);
  broken.points[0].v = null;
  assert.throws(() => validateFrame(broken, 1));
});

test("all 40 single-level responses retain their own XYZ and zero vectors", async () => {
  const { validateFrame, summarizeFlow } = await import("../frontend/app.js");
  for (let frame = 0; frame < 10; frame++) {
    const full = points.map(({ id, x, y, z, frames }) => {
      const [u, v, w] = frames[frame];
      return { id, x, y, z, u, v, w };
    });
    for (const height of [13, 20, 30, 44]) {
      const slice = full.filter((p) => p.z === height);
      assert.equal(validateFrame({ frame, points: slice }, frame, height), slice);
      if (frame === 0) assert.equal(summarizeFlow(slice).moving, 0);
      assert.throws(() => validateFrame({ frame, points: full }, frame, height));
      assert.throws(() => validateFrame({ frame, points: slice }, frame));
      const bad = slice.slice();
      bad[0] = full.find((p) => p.z !== height);
      assert.throws(() => validateFrame({ frame, points: bad }, frame, height));
    }
  }
});

test("reuse the displayed full frame, fetch missing slices and restore 3D", async () => {
  const { readFlowFrame } = await import("../frontend/app.js");
  const requests = [];
  const load = async (url) => {
    requests.push(url.pathname + url.search);
    const frame = Number(url.searchParams.get("frame"));
    const height = Number(url.searchParams.get("height"));
    return {
      frame,
      points: points.filter((p) => !height || p.z === height)
        .map(({ id, x, y, z, frames }) => {
          const [u, v, w] = frames[frame];
          return { id, x, y, z, u, v, w };
        }),
    };
  };
  const read = (frame, height, current) =>
    readFlowFrame("http://localhost:8765", load, frame, height, current);
  const full = await read(9, 0);
  assert.equal(await read(9, 20, full), full);
  const single = await read(8, 20, full);
  assert.equal(single.points.length, 182);
  assert.equal(await read(8, 20, single), single);
  const another = await read(8, 44, single);
  assert.ok(another.points.every((p) => p.z === 44));
  const restored = await read(8, 0, another);
  assert.equal(restored.points.length, 728);
  assert.deepEqual(requests, [
    "/api/flow?frame=9",
    "/api/flow?frame=8&height=20",
    "/api/flow?frame=8&height=44",
    "/api/flow?frame=8",
  ]);
});
