import fs from "node:fs";
import path from "node:path";
import { prepareContext } from "./retriever.js";
import { loadConfig } from "./indexer.js";
import { loadState, saveBenchmark } from "./storage.js";
import { nowIso } from "./utils.js";

const DEFAULT_TASKS = [
  {
    name: "find-add-function",
    task: "Find the addition logic and related tests",
    objective: "ground a code change with minimal context"
  },
  {
    name: "verify-subtract-tests",
    task: "Find subtraction implementation and regression tests",
    objective: "prefer implementation and test evidence"
  }
];

export function runBenchmark(root, tasks = DEFAULT_TASKS) {
  const config = loadConfig(root);
  const state = loadState(root, config);
  const results = tasks.map((task) => {
    const pack = prepareContext(root, task);
    const naiveTokens = state.index.files.reduce((sum, file) => sum + Math.ceil(file.bytes / 4), 0);
    return {
      ...task,
      timestamp: nowIso(),
      selectedCount: pack.stats.selectedCount,
      usedTokens: pack.stats.usedTokens,
      naiveTokens,
      savedTokens: Math.max(0, naiveTokens - pack.stats.usedTokens),
      references: pack.references
    };
  });
  state.benchmark.runs.push(...results);
  saveBenchmark(state.paths, state.benchmark);
  return results;
}

export function loadExampleTasks(root) {
  const filePath = path.join(root, "examples", "tasks.json");
  if (!fs.existsSync(filePath)) {
    return DEFAULT_TASKS;
  }
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}
