import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";

const dir = process.argv[2];
const read = (name) => JSON.parse(readFileSync(join(dir, name + ".json"), "utf8"));
for (const key of ["route","coverage","devices-near","devices-target","devices-ready","flow","flow-layer"]) {
  const original = read(key + "-before");
  const current = read(key + "-after");
  if (key === "flow-layer") original.points = original.points.filter((p) => p.z === 20);
  assert.deepEqual(current, original, key + ": response changed");
  if (key === "devices-target") {
    const d = current.rows[0];
    assert.equal(d.id, "IR-TK-411");
    assert.equal(d.stopId, 22);
    assert.equal(d.gained, 24);
    assert.equal(d.lost, 8);
  }
  if (key === "devices-near") assert.equal(current.total, 18);
  if (key === "route") assert.equal(current.device.device_id, "PTZ-03");
  console.log(key, current.total ?? current.device?.device_id ?? current.points.length);
}
