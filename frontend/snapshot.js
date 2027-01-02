import { edgeDistance } from "./patrol-map.js";
import { buildNetwork } from "./routing.js";

// Immutable course files, in the same metre frames as sql/15_patrol_distance.sql.
export function createSnapshot(roads, features, samples) {
  const network = buildNetwork(roads);
  const devices = features
    .map(({ properties, geometry }) => ({
      id: properties.SensorID,
      kind: properties.SensorModel,
      model: properties.ModelName,
      x: geometry.coordinates[0],
      y: geometry.coordinates[1],
      z: Number(properties.InstallHeight),
    }))
    .filter(({ x, y }) => x >= 457447.93 && x <= 458447.93 && y >= 3854454.9 && y <= 3854994.9);
  if (
    devices.length !== 1062 ||
    samples.length !== 728 ||
    network.roads.size !== 46 ||
    network.places.size !== 34 ||
    new Set(devices.map((d) => d.id)).size !== 1062 ||
    devices.some((d) => ![d.x, d.y, d.z].every(Number.isFinite))
  ) {
    throw new Error("随包数据不完整，请重新解压完整程序。");
  }
  function flow(frame, height = 0) {
    if (!Number.isInteger(frame) || frame < 0 || frame > 9 || ![0, 13, 20, 30, 44].includes(height))
      throw new Error("帧号或高度无效");
    const points = samples
      .filter((p) => !height || p.z === height)
      .map(({ id, x, y, z, frames }) => {
        const [u, v, w] = frames[frame];
        return { id, x, y, z, u, v, w };
      });
    return { frame, points };
  }
  function scene(frame, point, radius) {
    const result = flow(frame);
    const center = result.points.find((p) => p.id === point);
    if (!center || ![20, 50, 100].includes(radius)) throw new Error("采样点或半径无效");
    let planarCount = 0;
    const nearby = [];
    for (const d of devices) {
      const planar = (d.x - center.x) ** 2 + (d.y - center.y) ** 2;
      if (planar > radius ** 2 + 1e-7) continue;
      planarCount++;
      const distance = Math.sqrt(planar + (d.z - center.z) ** 2);
      if (distance <= radius + 1e-9) nearby.push({ id: d.id, distance: Math.min(radius, distance) });
    }
    nearby.sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));
    return { ...result, point, radius, devices, nearby, planarCount };
  }
  const sites = devices.map((d) => ({ ...d, x: d.x - 457447.93, y: 3854994.9 - d.y }));
  const distances = new Map();
  function road(n) {
    const item = network.roads.get("e-" + String(n).padStart(3, "0"));
    if (!item) throw new Error("未知路段");
    return item;
  }
  function length(legs) {
    return legs.reduce((sum, n) => sum + road(n).lengthMeters, 0);
  }
  function minimum(legs) {
    const nearest = new Float64Array(sites.length).fill(Infinity);
    for (const n of new Set(legs)) {
      if (!distances.has(n)) {
        const edge = road(n);
        distances.set(
          n,
          Float64Array.from(sites, (s) => edgeDistance(s, edge)),
        );
      }
      const values = distances.get(n);
      for (let i = 0; i < nearest.length; i++) nearest[i] = Math.min(nearest[i], values[i]);
    }
    return nearest;
  }
  function coverage(params) {
    const radius = Number(params.radius),
      page = Number(params.page),
      plans = JSON.parse(params.plans);
    if (!Number.isInteger(page) || page < 1 || !Number.isFinite(radius) || radius <= 0)
      throw new Error("覆盖范围或页码无效");
    const now = minimum(plans[0]),
      other = minimum(plans[-1]);
    const rows = [];
    let covered = 0,
      alternate = 0,
      lost = 0;
    for (const [i, s] of sites.entries()) {
      const a = now[i] <= radius,
        b = other[i] <= radius;
      covered += Number(a);
      alternate += Number(b);
      lost += Number(b && !a);
      if ({ covered: a, missed: !a, shared: a && b, only: a && !b, lost: b && !a }[params.scope])
        rows.push({ ...s, meters: now[i] });
    }
    rows.sort((a, b) => a.meters - b.meters || a.id.localeCompare(b.id));
    let suggestion;
    let bestMeters = Infinity,
      bestNet = 0;
    for (const key of Object.keys(plans)) {
      const stop = Number(key);
      if (stop <= 0) continue;
      const candidate = minimum(plans[key]);
      let gained = 0,
        dropped = 0;
      for (let i = 0; i < now.length; i++) {
        if (candidate[i] <= radius && now[i] > radius) gained++;
        if (candidate[i] > radius && now[i] <= radius) dropped++;
      }
      const net = gained - dropped,
        meters = length(plans[key]);
      if (net > 0 && (net > bestNet || (net === bestNet && meters < bestMeters))) {
        bestMeters = meters;
        bestNet = net;
        suggestion = {
          stop,
          net,
          gained,
          dropped,
          extraMeters: Number((meters - length(plans[0])).toFixed(1)),
        };
      }
    }
    return {
      total: sites.length,
      covered,
      alternate,
      lost,
      outside: features.length - sites.length,
      devices: rows.slice((page - 1) * 8, page * 8),
      suggestion,
    };
  }
  function schedule({ departure, speed, dwell, legs }) {
    const start = Date.parse(departure + ":00Z");
    if (!Number.isFinite(start) || !(Number(speed) > 0)) throw new Error("发车时间或车速无效");
    const stamp = (seconds) => new Date(start + seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
    let total = 0;
    return JSON.parse(legs).map((part, seq, all) => {
      const meters = length(part);
      total += meters;
      const seconds = Math.round((total * 3.6) / speed) + seq * dwell * 60;
      return {
        seq,
        meters,
        arrival: stamp(seconds),
        departure: stamp(seconds + (seq === all.length - 1 ? 0 : dwell * 60)),
      };
    });
  }
  return { flow, scene, coverage, schedule };
}
