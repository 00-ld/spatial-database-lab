import { recommendFleet } from "./fleet-time.js";

// Each solve owns a worker. A superseded choice can stop the search immediately.
self.onmessage = ({ data }) => {
  const { network, vehicles, blocked, targets } = data;
  self.postMessage(recommendFleet(network, vehicles, blocked, targets, data));
};
