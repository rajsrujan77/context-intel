import { runBenchmark } from "./benchmark.js";
import { attachProject, autoContext, ensureFreshIndex, installAutoMode, watchProject } from "./automation.js";
import { indexProject, initProject, loadConfig } from "./indexer.js";
import { createMemoryRecord, upsertMemory } from "./memory.js";
import { inspectSymbol, prepareContext, searchContext } from "./retriever.js";
import { loadState, saveGlobalMemory, saveProjectMemory } from "./storage.js";

export function init(root, projectName, overrides = {}) {
  return initProject(root, projectName, overrides);
}

export function index(root, overrides) {
  return indexProject(root, overrides);
}

export function autoPrepare(root, request = {}) {
  ensureFreshIndex(root, request.configOverrides || {});
  return autoContext(root, request);
}

export function status(root, overrides = {}) {
  const config = loadConfig(root, overrides);
  const state = loadState(root, config);
  return {
    project: config.projectName,
    indexedAt: state.index.indexedAt,
    files: state.index.files.length,
    chunks: state.index.chunks.length,
    symbols: state.index.symbols.length,
    projectMemory: state.projectMemory.records.length,
    globalMemory: state.globalMemory.records.length,
    qdrant: {
      enabled: Boolean(config.qdrant?.enabled),
      url: config.qdrant?.url || null
    }
  };
}

export function memoryQuery(root, query, overrides = {}) {
  const config = loadConfig(root, overrides);
  const state = loadState(root, config);
  const haystack = JSON.stringify([...state.projectMemory.records, ...state.globalMemory.records]).toLowerCase();
  return {
    found: haystack.includes(String(query || "").toLowerCase()),
    projectRecords: state.projectMemory.records.filter((record) => JSON.stringify(record).toLowerCase().includes(String(query || "").toLowerCase())),
    globalRecords: state.globalMemory.records.filter((record) => JSON.stringify(record).toLowerCase().includes(String(query || "").toLowerCase()))
  };
}

export function memorySave(root, payload, scope = "project", overrides = {}) {
  const config = loadConfig(root, overrides);
  const state = loadState(root, config);
  const record = createMemoryRecord({
    scope,
    kind: payload.kind || "note",
    signal: payload.signal || "manual_save",
    payload,
    weight: payload.weight || 0.9,
    source: "user",
    validated: Boolean(payload.validated)
  });
  if (scope === "global") {
    upsertMemory(state.globalMemory, record);
    saveGlobalMemory(state.paths, state.globalMemory);
  } else {
    upsertMemory(state.projectMemory, record);
    saveProjectMemory(state.paths, state.projectMemory);
  }
  return record;
}

export function recordOutcome(root, payload) {
  return memorySave(root, {
    ...payload,
    kind: payload.kind || "outcome",
    signal: payload.signal || "manual_outcome"
  }, payload.scope || "project", payload.configOverrides || {});
}

export const tools = {
  prepare_context: prepareContext,
  auto_context: autoPrepare,
  search_context: searchContext,
  inspect_symbol: (root, input) => inspectSymbol(root, input.symbol),
  record_outcome: recordOutcome,
  memory_query: (root, input) => memoryQuery(root, input.query, input.configOverrides || {}),
  memory_save: (root, input) => memorySave(root, input, input.scope, input.configOverrides || {}),
  index_status: (root, input) => status(root, input?.configOverrides || {}),
  benchmark: (root) => runBenchmark(root)
};

export { installAutoMode, watchProject, ensureFreshIndex };
export { attachProject };
