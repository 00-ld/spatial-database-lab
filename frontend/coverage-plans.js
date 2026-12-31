import { createRoutePlanner } from "./routing.js";

function roadNumbers(route) {
  return route.legs.flatMap((leg) =>
    leg.roads.map((id) => Number(id.slice(2))),
  );
}

// Candidate generation must match "add stop" exactly, including closures and the chosen order mode.
export function candidatePlans(network, stops, blocked, isOptimal, route) {
  const plan = createRoutePlanner(network, blocked);
  const alternate = plan(stops, !isOptimal);
  return collectPlans(network, stops, isOptimal, plan, route, alternate);
}

// The comparison dialog and the device search must use the same ordered road IDs.
export function planTask(network, stops, blocked, isOptimal) {
  const plan = createRoutePlanner(network, blocked);
  const route = plan(stops, isOptimal);
  if (!route?.meters) return { route, alternate: route, plans: null };
  const alternate = plan(stops, !isOptimal);
  const plans = collectPlans(network, stops, isOptimal, plan, route, alternate);
  return { route, alternate, plans };
}

function collectPlans(network, stops, isOptimal, plan, route, alternate) {
  const plans = { 0: roadNumbers(route), "-1": roadNumbers(alternate) };
  if (stops.length < 8) {
    for (const id of network.places.keys()) {
      if (stops.includes(id)) continue;
      const trial = [...stops.slice(0, -1), id, stops.at(-1)];
      const candidate = plan(trial, isOptimal);
      if (candidate) plans[Number(id.slice(2))] = roadNumbers(candidate);
    }
  }
  return plans;
}
