// A stop is the projection onto a road actually traversed by the vehicle.
// SQL Server supplies the full-precision point-to-polyline distance. Walking
// is a round trip from the parked vehicle, rounded once, independent of driving.
import { visitPosition } from "./required-route.js";

const drive = (meters, speed) => Math.round(3.6 * meters / speed);
const walk = (meters, speed) => speed ? Math.round(7.2 * meters / speed) : 0;
const order = (a, b) => a.atMeters - b.atMeters || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function fieldCosts(network, targets, { speed, parkingSeconds = 0, walkSpeed = 0 }) {
  if (!Number.isSafeInteger(parkingSeconds) || parkingSeconds < 0 || parkingSeconds > 86400 ||
      !Number.isFinite(walkSpeed) || walkSpeed < 0 || (walkSpeed > 0 && walkSpeed < 0.1))
    throw new Error("请核对停车时长和步行速度");
  const byRoad = new Map(), byId = new Map();
  for (const t of targets) {
    byId.set(t.id, t);
    for (const { road, meters } of t.roads) {
      if (!byRoad.has(road)) byRoad.set(road, []);
      byRoad.get(road).push({ target: t, meters, road });
    }
  }
  const overhead = (meters) => parkingSeconds + walk(meters, walkSpeed);

  // Index each driver's future opportunities once. Match oriented polyline
  // vertices to the route, not straight chords between junctions. A road can
  // occur more than once, so only reject occurrences already passed.
  function slots(route, fromMeters) {
    const stops = new Map();
    let first = 0;
    for (const leg of route.legs) {
      for (const key of leg.roads) {
        const edge = network.roads.get(key), road = Number(key.slice(2));
        const start = first;
        for (let i = 1; i < edge.points.length; i++) {
          const a = edge.points[i - 1], b = edge.points[i];
          if (a.x !== b.x || a.y !== b.y) first++;
        }
        if (!byRoad.has(road) || route.points[first].meters < fromMeters) continue;
        const points = route.points.slice(start, first + 1);
        for (const { target, meters } of byRoad.get(road)) {
          const id = target.id, old = stops.get(id);
          if (old && (!walkSpeed || old.meters <= meters)) continue;
          const atMeters = visitPosition(points, 0, target);
          if (atMeters >= fromMeters) stops.set(id, { id, road, meters, atMeters });
        }
      }
    }
    return stops;
  }

  function reschedule(route, visits, completed, delaySeconds) {
    let service = 0, walking = 0;
    visits = visits.map((v, i) => {
      const before = i < completed ? v.delaySeconds ?? 0 : delaySeconds;
      const serviceSeconds = byId.get(v.id).serviceSeconds;
      const walkingSeconds = walk(v.meters, walkSpeed);
      const arrivalSeconds = drive(v.atMeters, speed) + service + i * parkingSeconds + walking + before;
      service += serviceSeconds;
      walking += walkingSeconds;
      return { ...v, completed: i < completed, serviceSeconds, walkingSeconds, parkingSeconds,
        delaySeconds: before, arrivalSeconds,
        finishSeconds: arrivalSeconds + serviceSeconds + parkingSeconds + walkingSeconds };
    });
    const drivingSeconds = drive(route.meters, speed);
    return { ...route, visits, completed, delaySeconds, drivingSeconds,
      parkingSeconds: parkingSeconds * visits.length, walkingSeconds: walking, serviceSeconds: service,
      finishSeconds: drivingSeconds + delaySeconds + service + walking + parkingSeconds * visits.length };
  }

  function adjust(routes, progress) {
    const live = Boolean(progress), cars = [];
    const work = (v) => byId.get(v.id).serviceSeconds + overhead(v.meters);
    for (const route of routes) {
      const { completed = 0, delaySeconds = 0 } = progress?.find((p) => p.id === route.id) ?? {};
      if (!Number.isInteger(completed) || completed < (route.completed ?? 0) || completed > route.visits.length ||
          !Number.isSafeInteger(delaySeconds) || delaySeconds < (route.delaySeconds ?? 0) || delaySeconds > 86400)
        throw new Error("请核对各车累计完成数量和延误时间");
      const fixed = route.visits.slice(0, completed), remaining = route.visits.slice(completed);
      const choices = remaining.length ? slots(route, fixed.at(-1)?.atMeters ?? 0) : new Map();
      const pending = new Map(remaining.map((v) => [v.id, live ? v : choices.get(v.id)]));
      const total = drive(route.meters, speed) + delaySeconds +
        [...fixed, ...pending.values()].reduce((sum, v) => sum + work(v), 0);
      cars.push({ route, fixed, pending, choices, total, delaySeconds });
    }

    const previousFinishSeconds = Math.max(...cars.map((c) => c.total));
    // No changes to the issued road sequence. Transfer a remaining device
    // only if the recipient can stop ahead and the new completion times improve.
    for (let step = 0; step < Math.min(128, targets.length); step++) {
      const times = cars.map((c) => c.total);
      const latest = Math.max(...times);
      let best = latest, spread = latest - Math.min(...times), change;
      for (const [i, from] of cars.entries()) {
        if (!live && from.pending.size < 2) continue;
        for (const [j, to] of cars.entries()) {
          if (to.total >= from.total) continue;
          for (const v of from.pending.values()) {
            const next = to.choices.get(v.id);
            if (!next || to.total + work(next) > best) continue;
            const left = from.total - work(v), right = to.total + work(next);
            times[i] = left;
            times[j] = right;
            const finish = Math.max(...times), gap = finish - Math.min(...times);
            times[i] = from.total;
            times[j] = to.total;
            if (finish < best || (finish === best && gap < spread)) {
              best = finish;
              spread = gap;
              change = { from, to, next, left, right };
            }
          }
        }
      }
      if (!change) break;
      const { from, to, next, left, right } = change;
      from.pending.delete(next.id);
      to.pending.set(next.id, next);
      from.total = left;
      to.total = right;
    }

    const assigned = cars.map(({ route, fixed, pending, delaySeconds }) =>
      reschedule(route, fixed.concat([...pending.values()].sort(order)), fixed.length, delaySeconds));
    return { routes: assigned, previousFinishSeconds };
  }
  return { adjust, overhead };
}

// Carry the dispatched fleet through a live update, including any vehicles
// which have finished all their checks and still need to reach their depot.
export function replan(field, { routes, progress }, fleet, blocked, jobs, unassigned, budgetSeconds) {
  const invalid = () => { throw new Error("巡检进度与已派发的任务不一致"); };
  if (!routes.length || routes.length !== new Set(routes.map((r) => r.id)).size ||
      !Array.isArray(progress) || progress.length !== routes.length ||
      routes.some((r) => !progress.some((p) => p.id === r.id))) invalid();
  const owners = new Map(), pending = new Set(jobs.map((j) => j.id));
  for (const r of routes) {
    if (!fleet.some((v) => v.id === r.id && v.start === r.start && v.end === r.end) ||
        r.legs.some((leg) => leg.roads.some((key) => blocked.has(key)))) invalid();
    for (const v of r.visits) {
      if (!pending.delete(v.id)) invalid();
      owners.set(v.id, r.id);
    }
  }
  if (pending.size) invalid();
  const result = field.adjust(routes, progress);
  const times = result.routes.map((r) => r.finishSeconds), finishSeconds = Math.max(...times);
  const spreadSeconds = finishSeconds - Math.min(...times);
  const onTime = !unassigned.length && finishSeconds <= budgetSeconds;
  const transfers = [];
  for (const r of result.routes) {
    for (const { id } of r.visits) {
      const from = owners.get(id);
      if (from !== r.id) transfers.push({ id, from, to: r.id });
    }
  }
  const option = { count: routes.length, ids: routes.map((r) => r.id), assigned: owners.size,
    meters: routes.reduce((sum, r) => sum + r.meters, 0), finishSeconds, spreadSeconds, onTime };
  return { ...result, unassigned, options: [option], transfers, finishSeconds, spreadSeconds, onTime };
}
