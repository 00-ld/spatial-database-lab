import { readFileSync } from "node:fs";
import { buildNetwork } from "../frontend/routing.js";
import { planTask } from "../frontend/coverage-plans.js";

const graph = JSON.parse(readFileSync(new URL("../data/patrol.json", import.meta.url)));
const stops = ["n-015", "n-003", "n-024", "n-023", "n-017"];
console.log(JSON.stringify(planTask(buildNetwork(graph), stops, new Set(), true).plans));
