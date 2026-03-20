import { nowIso, sha1 } from "./utils.js";

export function createMemoryRecord({
  scope,
  kind,
  signal,
  payload,
  weight = 0.5,
  source = "system",
  validated = false
}) {
  return {
    id: sha1(JSON.stringify({ scope, kind, signal, payload })),
    scope,
    kind,
    signal,
    payload,
    weight,
    source,
    validated,
    updatedAt: nowIso()
  };
}

export function upsertMemory(memoryState, record) {
  const existingIndex = memoryState.records.findIndex((item) => item.id === record.id);
  if (existingIndex >= 0) {
    memoryState.records[existingIndex] = {
      ...memoryState.records[existingIndex],
      ...record,
      updatedAt: nowIso()
    };
  } else {
    memoryState.records.push(record);
  }
  memoryState.records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return memoryState;
}

export function decayMemory(memoryState) {
  const cutoff = Date.now() - 1000 * 60 * 60 * 24 * 30 * 6;
  memoryState.records = memoryState.records
    .map((record) => {
      const age = Date.parse(record.updatedAt);
      const stale = Number.isFinite(age) && age < cutoff;
      return stale ? { ...record, weight: Math.max(0.1, record.weight * 0.7) } : record;
    })
    .filter((record) => record.weight >= 0.1);
  return memoryState;
}

export function searchMemory(records, terms) {
  if (!terms.length) {
    return [];
  }
  return records
    .map((record) => {
      const haystack = JSON.stringify(record).toLowerCase();
      const score = terms.reduce((sum, term) => sum + (haystack.includes(term) ? 1 : 0), 0) * record.weight;
      return { record, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
}
