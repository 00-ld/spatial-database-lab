import { createRoutePlanner } from "./routing.js";
import { planRequired, visitPosition } from "./required-route.js";

const roadId = (n) => "e-" + String(n).padStart(3, "0");
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const EPS = 1e-7;

// A service arc represents a whole road in one direction. The gaps between
// successive arcs are ordinary shortest paths on this snapshot of the network.
function roadCosts(network, blocked) {
  const plan = createRoutePlanner(network, blocked);
  const rows = new Map();
  function path(a, b) {
    if (!rows.has(a)) rows.set(a, new Map());
    const row = rows.get(a);
    if (!row.has(b)) row.set(b, plan([a, b]));
    return row.get(b);
  }
  const arcs = new Map();
  for (const road of network.roads.values()) {
    if (blocked.has(road.id)) continue;
    const { from, to, lengthMeters } = road;
    const ab = { from, to, lengthMeters, id: road.id };
    const ba = { from: to, to: from, lengthMeters, id: road.id };
    ab.reverse = ba;
    ba.reverse = ab;
    arcs.set(road.id, [ab, ba]);
  }
  return { arcs, path, dist: (a, b) => path(a, b)?.meters ?? Infinity };
}

export function insertion(car, options, dist) {
  const { start, end, sequence } = car;
  if (options.some((arc) => sequence.some((s) => s.id === arc.id))) return { delta: 0 };
  let result = null;
  for (const arc of options) {
    for (let i = 0; i <= sequence.length; i++) {
      const a = sequence[i - 1]?.to ?? start, b = sequence[i]?.from ?? end;
      const delta = dist(a, arc.from) + arc.lengthMeters + dist(arc.to, b) - dist(a, b);
      if (Number.isFinite(delta) && (!result || delta < result.delta - EPS))
        result = { i, arc, delta };
    }
  }
  return result;
}

// 2-opt on an undirected network: reversing a subwalk preserves all of its
// service roads and internal gap lengths. Only the two external gaps change.
function improve(car, dist) {
  const { sequence, start, end } = car;
  for (;;) {
    let best = -EPS, left, right;
    for (let i = 0; i < sequence.length; i++) {
      const a = sequence[i - 1]?.to ?? start, b = sequence[i].from;
      for (let j = i; j < sequence.length; j++) {
        const c = sequence[j].to, d = sequence[j + 1]?.from ?? end;
        const delta = dist(a, c) + dist(b, d) - dist(a, b) - dist(c, d);
        if (delta < best) {
          best = delta;
          left = i;
          right = j;
        }
      }
    }
    if (left == null) break;
    const n = right - left + 1;
    const flipped = sequence.slice(left, right + 1).reverse().map((arc) => arc.reverse);
    sequence.splice(left, n, ...flipped);
  }
}

function prepare(network, vehicles, targets, costs) {
  const { arcs, dist } = costs;
  const jobs = [], unassigned = [], groups = new Map();
  for (const target of targets) {
    if (!target.id || !Array.isArray(target.roads)) throw new Error("设备数据不完整");
    const options = [];
    for (const { road, meters } of target.roads) {
      const id = roadId(road);
      if (!Number.isInteger(road) || !network.roads.has(id) ||
          !Number.isFinite(meters) || meters < 0)
        throw new Error("设备与路段的距离数据异常");
      if (arcs.has(id)) options.push(...arcs.get(id));
    }
    options.sort(byId);
    const choices = [];
    for (const car of vehicles) {
      const base = dist(car.start, car.end);
      if (!Number.isFinite(base)) continue;
      const add = insertion({ ...car, sequence: [] }, options, dist);
      if (add) choices.push({ id: car.id, delta: add.delta });
    }
    if (!choices.length) {
      const reason = !target.roads.length ? "半径内无道路" :
        !options.length ? "候选路段全部封闭" : "没有可从起点经过设备并抵达终点的车辆";
      unassigned.push({ id: target.id, reason });
      continue;
    }
    const extras = choices.map((x) => x.delta).sort((a, b) => a - b);
    const key = JSON.stringify(choices.map((c) => c.id));
    if (!groups.has(key)) groups.set(key, { ids: choices.map((c) => c.id), size: 0 });
    const group = groups.get(key);
    group.size++;
    jobs.push({
      id: target.id, target, options, group, extra: extras[0],
      regret: (extras[1] ?? extras[0]) - extras[0],
    });
  }
  return { jobs, unassigned };
}

function assign(vehicles, jobs, dist, includeBase) {
  const cars = new Map(vehicles.map((v) => [v.id, {
    ...v, sequence: [], jobs: [], meters: dist(v.start, v.end),
  }]));
  // Reserve floor(n/k) jobs per car and distribute only n%k extra slots.
  // Isolated components may require a different split; never drop a job.
  const quotas = new Map();
  for (const job of jobs) {
    const { group } = job;
    if (!quotas.has(group)) {
      const { ids, size } = group;
      quotas.set(group, {
        min: Math.floor(size / ids.length),
        spare: size % ids.length,
        used: new Map(ids.map((id) => [id, 0])),
      });
    }
    const quota = quotas.get(group);
    let pick;
    for (const id of group.ids) {
      const used = quota.used.get(id);
      if (used >= quota.min + (quota.spare ? 1 : 0)) continue;
      const car = cars.get(id);
      const add = insertion(car, job.options, dist);
      const score = add.delta + (!includeBase || car.jobs.length ? 0 : car.meters);
      if (!pick || score < pick.score - EPS ||
          (Math.abs(score - pick.score) < EPS && car.meters < pick.car.meters))
        pick = { car, add, score };
    }
    const { car, add } = pick;
    const current = quota.used.get(car.id);
    if (current === quota.min) quota.spare--;
    quota.used.set(car.id, current + 1);
    if (add.arc) car.sequence.splice(add.i, 0, add.arc);
    car.meters += add.delta;
    car.jobs.push(job);
  }
  return [...cars.values()].filter((car) => car.jobs.length);
}

// Candidate sets A ⊆ B: visiting any road in A also satisfies B. An exact
// search needs only the inclusion-minimal sets, not one bit per installation.
function reducedJobs(car, dist) {
  const sets = car.jobs.map(({ target, options }) => ({
    target,
    ids: new Set(options.filter((arc) => Number.isFinite(dist(car.start, arc.from)))
      .map((arc) => arc.id)),
  })).sort((a, b) => a.ids.size - b.ids.size);
  const minimal = [];
  for (const entry of sets) {
    if (minimal.some((s) => [...s.ids].every((id) => entry.ids.has(id)))) continue;
    minimal.push(entry);
    if (minimal.length > 8) return null;
  }
  return minimal.map((s) => s.target);
}

export function routeFor(network, car, blocked, costs) {
  const { start, end, sequence } = car;
  const minimal = reducedJobs(car, costs.dist);
  const roads = [];
  if (minimal) {
    const result = planRequired(network, [start, end], blocked, minimal);
    roads.push(...result.legs[0].roads);
  } else {
    improve(car, costs.dist);
    let node = start;
    for (const arc of sequence) {
      roads.push(...costs.path(node, arc.from).legs[0].roads, arc.id);
      node = arc.to;
    }
    roads.push(...costs.path(node, end).legs[0].roads);
  }

  return followRoads(network, car, roads, Boolean(minimal));
}

export function followRoads(network, { id, start, end, jobs }, roads, exact = false) {
  // The first qualifying road may be part of a connecting shortest path.
  const pending = new Map(jobs.map((j) => [j.id, j.target]));
  const points = [{ ...network.places.get(start), meters: 0 }], visits = [];
  let current = start, meters = 0;
  for (const key of roads) {
    const edge = network.roads.get(key), road = Number(key.slice(2));
    const reverse = edge.to === current, first = points.length - 1;
    const vertices = reverse ? [...edge.points].reverse() : edge.points;
    for (const { x, y } of vertices.slice(1)) {
      const prev = points.at(-1);
      const length = Math.hypot(x - prev.x, y - prev.y);
      if (!length) continue;
      meters += length;
      points.push({ x, y, meters });
    }
    current = reverse ? edge.from : edge.to;
    for (const target of pending.values()) {
      const entry = target.roads.find((r) => r.road === road);
      if (!entry) continue;
      visits.push({ id: target.id, road, meters: entry.meters,
        atMeters: visitPosition(points, first, target) });
      pending.delete(target.id);
    }
  }
  if (pending.size || current !== end) throw new Error("路线不完整，请重新规划");
  visits.sort((a, b) => a.atMeters - b.atMeters || byId(a, b));
  const legs = [{ from: start, to: end, roads, meters, arrival: meters }];
  return { id, start, end, meters, points, legs, visits, exact };
}

// A single prepared road snapshot can serve every candidate vehicle subset.
export function fleetProblem(network, vehicles, blocked, targets) {
  if (!Array.isArray(vehicles) || !vehicles.length || vehicles.length > 4 ||
      new Set(vehicles.map((v) => v.id)).size !== vehicles.length ||
      vehicles.some((v) => !v.id || !network.places.has(v.start) || !network.places.has(v.end)))
    throw new Error("请选择 1 至 4 辆起终点有效的不同巡检车");
  if (!Array.isArray(targets) || new Set(targets.map((t) => t.id)).size !== targets.length)
    throw new Error("必查设备编号不可重复");
  const costs = roadCosts(network, blocked);
  const fleet = [...vehicles].sort(byId);
  const { jobs, unassigned } = prepare(network, fleet, [...targets].sort(byId), costs);
  return { costs, fleet, jobs, unassigned };
}

/** Balance device counts, then compare several network-aware insertion orders.
 * Exactness is per fixed assignment only. Fleet assignment is heuristic. */
export function planFleet(network, vehicles, blocked, targets) {
  const { costs, fleet, jobs, unassigned } = fleetProblem(network, vehicles, blocked, targets);
  const orders = [
    (a, b) => a.options.length - b.options.length || b.regret - a.regret,
    (a, b) => b.extra - a.extra || a.options.length - b.options.length,
    (a, b) => b.regret - a.regret || b.extra - a.extra,
    (a, b) => a.target.x - b.target.x,
    (a, b) => b.target.x - a.target.x,
    (a, b) => a.target.y - b.target.y,
    (a, b) => b.target.y - a.target.y,
  ];
  let best = Infinity, routes = [];
  // Try both scattering by marginal detour and concentrating on already
  // active vehicles. Include the actual depot legs in every final score.
  for (const compare of orders) {
    const ordered = [...jobs].sort((a, b) => a.group.ids.length - b.group.ids.length ||
      compare(a, b) || byId(a, b));
    for (const includeBase of fleet.length === 1 ? [false] : [false, true]) {
      const candidate = assign(fleet, ordered, costs.dist, includeBase)
        .map((car) => routeFor(network, car, blocked, costs));
      const score = candidate.reduce((sum, r) => sum + r.meters, 0) +
        Math.max(0, ...candidate.map((r) => r.meters));
      if (score < best - EPS) {
        best = score;
        routes = candidate;
      }
    }
  }
  return { routes, unassigned };
}
