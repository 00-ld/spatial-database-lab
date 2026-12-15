import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { inspectionCsv, inspectionGroups } from "../frontend/app.js";

function device(id, x, y, group_id, height_m, distance_m = 0) {
  return { device_id: id, x, y, group_id, height_m, distance_m };
}

function result(rows) {
  const map = new Map();
  for (const { x, y, group_id } of rows) {
    if (!map.has(group_id)) map.set(group_id, { x, y, group_id, devices: 0 });
    map.get(group_id).devices++;
  }
  return { checklist: rows, points: [...map.values()], total: rows.length };
}

test("coordinate groups preserve heights, exact XY, and individual device rows", () => {
  const sample = result([
    device("A-1", 100, 200, "exact-a", 2),
    device("A-2", 100, 200, "exact-a", 8),
    device("B-1", 100.0000001, 200, "exact-b", 3),
    device("C-1", 124, 200, "boundary", 4, 24),
  ]);
  const groups = inspectionGroups(sample);
  assert.equal(groups.length, 3);
  assert.deepEqual(groups[0].rows.map((row) => row.height_m), [2, 8]);
  assert.equal(groups[0].x.toFixed(6), groups[1].x.toFixed(6));
  assert.notEqual(groups[0].group_id, groups[1].group_id);
  const csv = inspectionCsv({ center: { x: 100, y: 200, radius: 24 }, groups });
  assert.match(csv, /"坐标组 1","exact-a","100","200","A-2","","","8","0\.000","",""/);
  assert.match(csv, /"坐标组 2","exact-b","100\.0000001","200","B-1"/);
  assert.match(csv, /"坐标组 3","boundary","124","200","C-1","","","4","24\.000"/);
  assert.equal(csv.split("\r\n").length, 7);
});

test("invalid or partial snapshots cannot be exported as valid", () => {
  const a = device("A", 1, 2, "x-y", 3);
  const b = device("B", 1, 2, "x-y", 4);
  assert.throws(() => inspectionGroups({ ...result([a, b]), checklist: [a] }), /清单不完整/);
  assert.throws(() => inspectionGroups(result([a, { ...b, device_id: "A" }])), /不一致/);
  assert.throws(() => inspectionGroups(result([a, { ...b, y: 5 }])), /不一致/);
  assert.deepEqual(inspectionGroups(result([])), []);
});

test("100 m public snapshot agrees by full group membership and each CSV row", () => {
  const collection = JSON.parse(readFileSync(new URL("../data/devices.geojson", import.meta.url)));
  const center = { x: 458012.818, y: 3854827.461, radius: 100 };
  const rows = collection.features.flatMap(({ geometry, properties }) => {
    const [x, y] = geometry.coordinates;
    const distance = Math.hypot(x - center.x, y - center.y);
    return distance <= center.radius ? [
      device(properties.SensorID, x, y, x + "|" + y, Number(properties.InstallHeight), distance),
    ] : [];
  }).sort((a, b) => a.distance_m - b.distance_m);
  const groups = inspectionGroups(result(rows));
  assert.equal(rows.length, 81);
  assert.equal(groups.length, 42);
  assert.equal(groups.filter((group) => group.rows.length > 1).length, 25);
  const csv = inspectionCsv({ center, groups });
  assert.equal(csv.split("\r\n").length, 84);
  for (const group of groups) {
    const expected = rows.filter((row) => row.x === group.x && row.y === group.y)
      .map((row) => row.device_id);
    assert.deepEqual(group.rows.map((row) => row.device_id), expected);
    const actual = csv.split("\r\n").slice(3)
      .map((line) => line.split('","'))
      .filter((cells) => cells[1] === group.group_id).map((cells) => cells[4]);
    assert.deepEqual(actual, expected);
  }
});
