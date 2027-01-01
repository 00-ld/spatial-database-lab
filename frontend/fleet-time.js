import { fieldCosts, replan } from "./fleet-adjust.js";
import { fleetProblem, insertion, routeFor, followRoads } from "./fleet-route.js";

const byId = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const seconds = (meters, speed) => Math.round(3.6 * meters / speed);

// Prefer the last return time. Among otherwise equal candidates minimize
// differences in finishing times, and then the actual distance travelled.
function metrics(times, meters) {
  const finishSeconds = Math.max(...times);
  return { finishSeconds, spreadSeconds: finishSeconds - Math.min(...times), meters };
}

function compare(a, b) {
  return a.finishSeconds - b.finishSeconds || a.spreadSeconds - b.spreadSeconds ||
    a.meters - b.meters;
}

// Insert restricted or time-consuming jobs first. A second penalty on detours
// keeps a slightly busier driver on a nearby road competitive with a distant one.
function distribute(team, ordered, costs, speed, penalty) {
  const cars = team.map((v) => ({
    ...v, sequence: [], jobs: [], meters: costs.dist(v.start, v.end), work: 0,
  }));
  let idle = cars.length;
  const unassigned = [];
  for (const [i, job] of ordered.entries()) {
    let pick;
    for (const car of cars) {
      if (!job.group.ids.includes(car.id)) continue;
      const add = insertion(car, job.options, costs.dist);
      const delay = (car.meters + (1 + penalty) * add.delta) * 3.6 / speed;
      const score = car.work + delay;
      const needsWork = !car.jobs.length && ordered.length - i <= idle;
      if (!pick || (needsWork && !pick.needsWork) ||
          (needsWork === pick.needsWork && score < pick.score)) {
        pick = { car, add, score, needsWork };
      }
    }
    if (!pick) {
      unassigned.push({ id: job.id, reason: "所选车辆无法抵达" });
      continue;
    }
    const { car, add } = pick;
    if (!car.jobs.length) idle--;
    if (add.arc) car.sequence.splice(add.i, 0, add.arc);
    car.meters += add.delta;
    car.work += job.target.serviceSeconds;
    car.jobs.push(job);
  }
  return { cars: cars.filter((c) => c.jobs.length), unassigned };
}

// Equal sets of candidate roads imply the same driving constraint, even for
// devices with different service times. For compact zones cache a shortest
// route length per vehicle and set of constraints across all trial exchanges.
function exchangeModel(network, blocked, costs, jobs) {
  const classes = new Map();
  for (const job of jobs) {
    const key = job.options.map((a) => a.id).join();
    if (!classes.has(key)) classes.set(key, classes.size);
    if (classes.size > 8) return null;
    job.groupIndex = classes.get(key);
  }
  const representatives = Array(classes.size);
  for (const job of jobs) representatives[job.groupIndex] = job;
  const cache = new Map();
  return function length(car, mask) {
    if (!cache.has(car.id)) cache.set(car.id, new Map());
    const row = cache.get(car.id);
    if (!row.has(mask)) {
      const jobs = representatives.filter((_, i) => mask & (1 << i));
      row.set(mask, routeFor(network, { ...car, jobs }, blocked, costs).meters);
    }
    return row.get(mask);
  };
}

function transfers(car) {
  const counts = Array(16).fill(0), types = new Map();
  for (const job of car.jobs) {
    counts[job.groupIndex]++;
    // Bound trial pairs for lists with hundreds of individual time overrides.
    if (types.size < 64) types.set(job.groupIndex + ":" + job.target.serviceSeconds, job);
  }
  const mask = counts.reduce((m, n, i) => n ? m | (1 << i) : m, 0);
  return [null, ...types.values()].map((job) => ({
    job, work: job?.target.serviceSeconds ?? 0,
    add: job ? 1 << job.groupIndex : 0,
    remaining: job && counts[job.groupIndex] === 1 ? mask ^ (1 << job.groupIndex) : mask,
  }));
}

// Try moving one device or swapping two. Compare the actual changed driving
// distances, not just the sum of minutes spent checking devices.
function balance(cars, speed, length) {
  if (cars.length < 2) return;
  for (let step = 0; step < 24; step++) {
    const moves = cars.map(transfers);
    const meters = cars.map((c, i) => length(c, moves[i][0].remaining));
    const times = cars.map((c, i) => c.work + seconds(meters[i], speed));
    const total = meters.reduce((a, b) => a + b);
    let best = metrics(times, total), change;
    for (let i = 0; i < cars.length; i++) {
      for (let j = 0; j < i; j++) {
        const a = cars[i], b = cars[j];
        for (const out of moves[i]) {
          if (out.job && !out.job.group.ids.includes(b.id)) continue;
          for (const back of moves[j]) {
            if (back.job && !back.job.group.ids.includes(a.id)) continue;
            if (!out.job && !back.job) continue;
            const maskA = out.remaining | back.add, maskB = back.remaining | out.add;
            if (!maskA || !maskB) continue;
            const ma = length(a, maskA), mb = length(b, maskB);
            const candidate = [...times];
            candidate[i] = a.work - out.work + back.work + seconds(ma, speed);
            candidate[j] = b.work - back.work + out.work + seconds(mb, speed);
            const value = metrics(candidate, total - meters[i] - meters[j] + ma + mb);
            if (compare(value, best) < -1e-7) {
              best = value;
              change = { a, b, out, back };
            }
          }
        }
      }
    }
    if (!change) break;
    const { a, b, out, back } = change;
    a.changed = b.changed = true;
    if (out.job) b.jobs.push(...a.jobs.splice(a.jobs.indexOf(out.job), 1));
    if (back.job) a.jobs.push(...b.jobs.splice(b.jobs.indexOf(back.job), 1));
    a.work += back.work - out.work;
    b.work += out.work - back.work;
  }
}

// For a large zone, reuse already optimized paths. A job may move only
// to another car that actually passes one of its eligible roads. Encode the
// available cars as a mask so identical transfers are evaluated just once.
function balanceAlongRoutes(network, cars, speed, routes) {
  if (cars.length < 2) return routes;
  const roads = routes.map((r) => r.legs[0].roads);
  const covered = roads.map((keys) => new Set(keys));
  const lengths = new Map(routes.map((r) => [r.id, r.meters]));
  for (const car of cars) {
    car.jobs = car.jobs.map((job) => {
      let mask = 0;
      const ids = [];
      for (const [i, set] of covered.entries()) {
        if (job.options.some((arc) => set.has(arc.id))) {
          mask |= 1 << i;
          ids.push(cars[i].id);
        }
      }
      return { ...job, groupIndex: mask, group: { ids } };
    });
  }
  balance(cars, speed, (car) => lengths.get(car.id));
  return cars.map((car, i) => car.changed ? followRoads(network, car, roads[i]) : routes[i]);
}

function schedule(route, speed, service) {
  let work = 0;
  for (const visit of route.visits) {
    visit.arrivalSeconds = seconds(visit.atMeters, speed) + work;
    visit.serviceSeconds = service.get(visit.id);
    visit.finishSeconds = visit.arrivalSeconds + visit.serviceSeconds;
    work += visit.serviceSeconds;
  }
  route.serviceSeconds = work;
  route.drivingSeconds = seconds(route.meters, speed);
  route.finishSeconds = route.drivingSeconds + work;
  return route;
}

function rank(a, b) {
  return b.assigned - a.assigned || Number(b.onTime) - Number(a.onTime) ||
    (a.onTime && a.count - b.count) || compare(a, b) || a.count - b.count;
}

/** Evaluate every nonempty vehicle subset. The split is heuristic; the route
 * solver reports exactness only for its own fixed assignment of devices.
 * All times are elapsed seconds from the common departure, including return.
 */
export function recommendFleet(network, vehicles, blocked, targets, settings) {
  const { speed, budgetSeconds, parkingSeconds = 0, walkSpeed = 0, live } = settings;
  if (!Number.isFinite(speed) || speed <= 0 || !Number.isSafeInteger(budgetSeconds) || budgetSeconds < 0)
    throw new Error("请核对车速和截止时间");
  const { fleet, costs, jobs, unassigned } = fleetProblem(network, vehicles, blocked, targets);
  const service = new Map();
  for (const { id, serviceSeconds } of targets) {
    if (!Number.isInteger(serviceSeconds) || serviceSeconds < 1 || serviceSeconds > 86400)
      throw new Error("请核对设备检查时长");
    service.set(id, serviceSeconds);
  }
  const field = live || parkingSeconds !== 0 || walkSpeed !== 0 ? fieldCosts(network, targets, settings) : null;
  if (live) return replan(field, live, fleet, blocked, jobs, unassigned, budgetSeconds);
  // For insertion and exchange use the cheapest reachable parking/foot cost.
  // Score every resulting plan again at the actual stops on its driven roads.
  if (field) for (const job of jobs) {
    const overhead = Math.min(...job.target.roads.filter((r) =>
      job.options.some((arc) => Number(arc.id.slice(2)) === r.road)).map((r) => field.overhead(r.meters)));
    job.target = { ...job.target, serviceSeconds: job.target.serviceSeconds + overhead };
  }
  if (!jobs.length) return {
    routes: [], unassigned, options: [], onTime: false, finishSeconds: 0, spreadSeconds: 0,
  };
  const length = exchangeModel(network, blocked, costs, jobs);
  const longest = (a, b) => b.target.serviceSeconds - a.target.serviceSeconds;
  const orders = [
    [longest, 0],
    [(a, b) => a.options.length - b.options.length || longest(a, b), 1],
    [(a, b) => a.target.x - b.target.x, 2],
    [(a, b) => b.target.y - a.target.y, 2],
  ].map(([sort, penalty]) => [
    [...jobs].sort((a, b) => a.group.ids.length - b.group.ids.length || sort(a, b) || byId(a, b)),
    penalty,
  ]);
  const choices = new Map();
  for (let mask = 1; mask < 1 << fleet.length; mask++) {
    const team = fleet.filter((_, i) => mask & (1 << i));
    if (team.length > jobs.length) continue;
    for (const [ordered, penalty] of orders) {
      const split = distribute(team, ordered, costs, speed, penalty);
      if (split.cars.length !== team.length) continue;
      if (length) balance(split.cars, speed, length);
      let routes = split.cars.map((c) => routeFor(network, c, blocked, costs));
      if (!length) routes = balanceAlongRoutes(network, split.cars, speed, routes);
      if (field) routes = field.adjust(routes).routes;
      const count = routes.length;
      const issueCount = split.unassigned.length + unassigned.length;
      const result = metrics(
        routes.map((r, i) => field ? r.finishSeconds : seconds(r.meters, speed) + split.cars[i].work),
        routes.reduce((sum, r) => sum + r.meters, 0),
      );
      const option = {
        count, ids: routes.map((r) => r.id), assigned: targets.length - issueCount,
        ...result, onTime: issueCount === 0 && result.finishSeconds <= budgetSeconds,
      };
      const prev = choices.get(count);
      if (!prev || rank(option, prev.option) < 0) {
        choices.set(count, { option, routes, missing: split.unassigned });
      }
      if (team.length === 1 && length) break;
    }
  }
  const plans = [...choices.values()].sort((a, b) => a.option.count - b.option.count);
  const best = plans.reduce((a, b) => rank(a.option, b.option) <= 0 ? a : b);
  const { onTime, finishSeconds, spreadSeconds } = best.option;
  return {
    routes: field ? best.routes : best.routes.map((r) => schedule(r, speed, service)),
    unassigned: [...unassigned, ...best.missing].sort(byId),
    options: plans.map((p) => p.option),
    onTime, finishSeconds, spreadSeconds,
  };
}
