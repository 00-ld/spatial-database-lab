/** Road vertices are in the registered image's local metre frame (Y increases south). */
export function buildNetwork({ nodes, edges }) {
  const places = new Map(nodes.map((n) => [n.id, n]));
  const roads = new Map(edges.map((e) => [e.id, e]));
  const adjacent = new Map(nodes.map((n) => [n.id, []]));
  const isPoint = (p) => Number.isFinite(p.x) && Number.isFinite(p.y);
  const matches = (a, b) => a && b && a.x === b.x && a.y === b.y;
  if (
    !nodes.length ||
    places.size !== nodes.length ||
    roads.size !== edges.length ||
    !nodes.every(isPoint)
  )
    throw new Error("路网节点不完整");
  for (const road of edges) {
    const { from, to, points, lengthMeters } = road;
    if (
      !Number.isFinite(lengthMeters) ||
      lengthMeters <= 0 ||
      from === to ||
      !points.every(isPoint) ||
      !matches(places.get(from), points[0]) ||
      !matches(places.get(to), points.at(-1))
    )
      throw new Error("路段端点或长度异常");
    let distance = 0;
    for (let i = 1; i < points.length; i++)
      distance += Math.hypot(
        points[i].x - points[i - 1].x,
        points[i].y - points[i - 1].y,
      );
    if (Math.abs(distance - lengthMeters) > 0.001)
      throw new Error("道路几何与里程不符");
    adjacent.get(from).push({ road, next: to, reverse: false });
    adjacent.get(to).push({ road, next: from, reverse: true });
  }
  return { places, roads, adjacent };
}

// One Dijkstra tree per distinct stop, shared across all candidate orders.
function shortestPaths(network, source, blocked) {
  const pending = new Set(network.places.keys()),
    costs = new Map([[source, 0]]),
    previous = new Map();
  while (pending.size) {
    let current,
      minimum = Infinity;
    for (const id of pending) {
      const cost = costs.get(id) ?? Infinity;
      if (cost < minimum) {
        minimum = cost;
        current = id;
      }
    }
    if (current === undefined) break;
    pending.delete(current);
    for (const step of network.adjacent.get(current)) {
      if (blocked.has(step.road.id) || !pending.has(step.next)) continue;
      const cost = minimum + step.road.lengthMeters;
      if (cost < (costs.get(step.next) ?? Infinity)) {
        costs.set(step.next, cost);
        previous.set(step.next, { ...step, from: current });
      }
    }
  }
  return { costs, previous };
}

// One immutable closure snapshot per planning batch. Never reuse paths across closures.
export function createRoutePlanner(network, blocked = new Set()) {
  const closed = new Set(blocked);
  for (const id of closed)
    if (!network.roads.has(id)) throw new Error("未知封闭路段");
  const trees = new Map();
  function tree(id) {
    if (!trees.has(id)) trees.set(id, shortestPaths(network, id, closed));
    return trees.get(id);
  }
  return (stops, optimize = false) => buildRoute(network, tree, stops, optimize);
}

export function planRoute(network, stops, blocked = new Set(), optimize = false) {
  return createRoutePlanner(network, blocked)(stops, optimize);
}

function buildRoute(network, tree, stops, optimize) {
  if (
    stops.length < 2 ||
    stops.length > 8 ||
    stops.some((id) => !network.places.has(id))
  )
    throw new Error("请指定起终点，最多添加 6 个巡检点");
  const cost = (a, b) => tree(a).costs.get(b) ?? Infinity;
  const distance = (ids) =>
    ids.slice(1).reduce((sum, id, i) => sum + cost(ids[i], id), 0);
  const originalMeters = distance(stops);
  if (!Number.isFinite(originalMeters)) return null;
  const start = stops[0],
    end = stops.at(-1),
    tasks = stops.slice(1, -1);
  // The bit mask only represents intermediate inspections. Endpoints stay fixed.
  const cache = new Map();
  function bestOrder(from, remaining) {
    if (!remaining) return { meters: cost(from, end), ids: [end] };
    const key = JSON.stringify([from, remaining]);
    if (cache.has(key)) return cache.get(key);
    let best = { meters: Infinity, ids: [] };
    tasks.forEach((next, i) => {
      if (!(remaining & (1 << i))) return;
      const tail = bestOrder(next, remaining ^ (1 << i));
      const meters = cost(from, next) + tail.meters;
      if (meters < best.meters - 1e-7)
        best = { meters, ids: [next, ...tail.ids] };
    });
    cache.set(key, best);
    return best;
  }
  const order = optimize
    ? [start, ...bestOrder(start, (1 << tasks.length) - 1).ids]
    : [...stops];
  const legs = [],
    points = [{ ...network.places.get(start), meters: 0 }];
  let traveled = 0;
  for (let i = 1; i < order.length; i++) {
    const from = order[i - 1],
      to = order[i],
      steps = [];
    for (let id = to; id !== from; ) {
      const step = tree(from).previous.get(id);
      steps.unshift(step);
      id = step.from;
    }
    for (const step of steps) {
      const vertices = step.reverse
        ? [...step.road.points].reverse()
        : step.road.points;
      for (const p of vertices.slice(1)) {
        const prev = points.at(-1);
        const delta = Math.hypot(p.x - prev.x, p.y - prev.y);
        if (!delta) continue;
        traveled += delta;
        points.push({ x: p.x, y: p.y, meters: traveled });
      }
    }
    legs.push({
      from,
      to,
      meters: cost(from, to),
      arrival: traveled,
      roads: steps.map((s) => s.road.id),
    });
  }
  return { order, legs, points, meters: traveled, originalMeters };
}

export function positionAt(route, meters) {
  const points = route.points;
  if (points.length === 1) return { ...points[0], angle: 0 };
  const offset = Math.max(0, Math.min(route.meters, meters));
  let i = 1;
  while (i < points.length - 1 && points[i].meters < offset) i++;
  const a = points[i - 1],
    b = points[i],
    ratio = (offset - a.meters) / (b.meters - a.meters);
  return {
    x: a.x + (b.x - a.x) * ratio,
    y: a.y + (b.y - a.y) * ratio,
    angle: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI,
  };
}
