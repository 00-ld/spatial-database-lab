import { planRoute } from "./routing.js";

function roadNumbers(route) {
  return route.legs.flatMap((leg) =>
    leg.roads.map((id) => Number(id.slice(2))),
  );
}

// Candidate generation must match "add stop" exactly, including closures and the chosen order mode.
export function candidatePlans(network, stops, blocked, isOptimal, route) {
  const plans = {
    0: roadNumbers(route),
    "-1": roadNumbers(planRoute(network, stops, blocked, !isOptimal)),
  };
  if (stops.length < 8) {
    for (const id of network.places.keys()) {
      if (stops.includes(id)) continue;
      const trial = [...stops.slice(0, -1), id, stops.at(-1)];
      const candidate = planRoute(network, trial, blocked, isOptimal);
      if (candidate) plans[Number(id.slice(2))] = roadNumbers(candidate);
    }
  }
  return plans;
}
