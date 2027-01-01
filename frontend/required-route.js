import { planRoute } from "./routing.js";

// A shorter path can supersede an entry. Discard stale entries on removal.
class Queue {
  items = [];
  push(state, cost) {
    const heap = this.items;
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].cost <= cost) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = { state, cost };
  }
  pop() {
    const heap = this.items;
    const first = heap[0], last = heap.pop();
    if (!heap.length) return first;
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (heap[child + 1]?.cost < heap[child].cost) child++;
      if (heap[child].cost >= last.cost) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return first;
  }
}

// Project onto the oriented polyline only to place the visit in travel order.
// SQL's full precision STDistance determines eligibility and reported distance.
export function visitPosition(points, first, target) {
  if (!Number.isFinite(target.x) || !Number.isFinite(target.y))
    return points[first].meters;
  let closest = Infinity, atMeters = points[first].meters;
  for (let i = first + 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const x = target.x - a.x, y = target.y - a.y;
    const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
    const distance = Math.hypot(x - t * dx, y - t * dy);
    if (distance < closest) {
      closest = distance;
      atMeters = a.meters + (b.meters - a.meters) * t;
    }
  }
  return atMeters;
}

function materialize(network, stops, targets, path) {
  const start = stops[0], end = stops.at(-1);
  const pending = new Set(stops.slice(1, -1));
  const order = [start], legs = [], visits = [];
  const points = [{ ...network.places.get(start), meters: 0 }];
  let meters = 0, roads = [], visited = 0;
  function arrive(to) {
    legs.push({
      from: order.at(-1), to, roads,
      arrival: meters, meters: meters - (legs.at(-1)?.arrival ?? 0),
    });
    roads = [];
    order.push(to);
  }
  for (const step of path) {
    const first = points.length - 1;
    const vertices = step.reverse ? [...step.road.points].reverse() : step.road.points;
    for (const { x, y } of vertices.slice(1)) {
      const prev = points.at(-1);
      const length = Math.hypot(x - prev.x, y - prev.y);
      if (!length) continue;
      meters += length;
      points.push({ x, y, meters });
    }
    roads.push(step.road.id);
    for (let i = 0; i < targets.length; i++) {
      const bit = 1 << i;
      if (!(step.devices & bit) || (visited & bit)) continue;
      const target = targets[i], road = Number(step.road.id.slice(2));
      visits.push({
        id: target.id, road,
        meters: target.roads.find((entry) => entry.road === road).meters,
        atMeters: visitPosition(points, first, target),
      });
      visited |= bit;
    }
    if (pending.delete(step.next)) arrive(step.next);
  }
  arrive(end);
  visits.sort((a, b) => a.atMeters - b.atMeters);
  return { order, legs, points, meters, originalMeters: meters, visits };
}

/**
 * Exact shortest walk on the registered bidirectional network. Each target
 * lists every road within the requested radius, as returned by SQL Server.
 * Passing an intermediate stop satisfies it. Visiting a road may satisfy
 * multiple devices. Revisiting a junction with more tasks done is allowed.
 */
export function planRequired(network, stops, blocked = new Set(), targets = []) {
  if (!Array.isArray(targets) || targets.length > 8 ||
      new Set(targets.map((t) => t.id)).size !== targets.length)
    throw new Error("请选择最多 8 台不同的必查设备");
  if (!targets.length) {
    const route = planRoute(network, stops, blocked, true);
    return route && { ...route, visits: [] };
  }
  const nodes = Array.from(network.places.keys());
  const index = new Map(nodes.map((id, i) => [id, i]));
  const via = stops.slice(1, -1);
  if (stops.length < 2 || via.length > 6 || stops.some((id) => !index.has(id)) ||
      new Set(via).size !== via.length || via.includes(stops[0]) || via.includes(stops.at(-1)))
    throw new Error("请检查起终点和中间站，最多设置 6 个不同的中间站");
  for (const id of blocked)
    if (!network.roads.has(id)) throw new Error("未知封闭路段");

  const masks = new Map();
  for (const [i, target] of targets.entries()) {
    if (!target.id || !Array.isArray(target.roads)) throw new Error("设备数据不完整");
    let reachable = false;
    for (const { road, meters } of target.roads) {
      const id = "e-" + String(road).padStart(3, "0");
      if (!Number.isInteger(road) || !network.roads.has(id) ||
          !Number.isFinite(meters) || meters < 0)
        throw new Error("设备与路段的距离数据异常");
      if (blocked.has(id)) continue;
      masks.set(id, (masks.get(id) ?? 0) | (1 << i));
      reachable = true;
    }
    if (!reachable) return null;
  }
  const stationBits = new Map(
    via.map((id, i) => [id, 1 << (targets.length + i)]),
  );
  const graph = nodes.map((id) => network.adjacent.get(id)
    .filter((step) => !blocked.has(step.road.id))
    .map((step) => ({
      ...step, node: index.get(step.next),
      devices: masks.get(step.road.id) ?? 0,
      station: stationBits.get(step.next) ?? 0,
    })));

  // Encode (mask, junction) in one integer. With 34 junctions and at most
  // 14 requirements there are at most 557,056 distinct states.
  const n = nodes.length, full = (1 << (targets.length + via.length)) - 1;
  const count = (full + 1) * n;
  const start = index.get(stops[0]), goal = full * n + index.get(stops.at(-1));
  const best = new Float64Array(count).fill(Infinity);
  const previous = new Int32Array(count);
  const arc = new Uint8Array(count);
  const queue = new Queue();
  best[start] = 0;
  queue.push(start, 0);
  while (queue.items.length) {
    const { state, cost } = queue.pop();
    if (cost !== best[state]) continue;
    if (state === goal) {
      const path = [];
      for (let s = goal; s !== start; s = previous[s])
        path.push(graph[previous[s] % n][arc[s]]);
      return materialize(network, stops, targets, path.reverse());
    }
    const edges = graph[state % n], mask = Math.floor(state / n);
    for (let i = 0; i < edges.length; i++) {
      const step = edges[i];
      const next = (mask | step.devices | step.station) * n + step.node;
      const distance = cost + step.road.lengthMeters;
      if (distance >= best[next]) continue;
      best[next] = distance;
      previous[next] = state;
      arc[next] = i;
      queue.push(next, distance);
    }
  }
  return null;
}
