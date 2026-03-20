import { estimateTokens } from "./tokenizer.js";
import {
  clamp,
  extractIdentifiers,
  splitIdentifierPieces,
  tokenizeTerms,
  toArray,
  unique
} from "./utils.js";
import { createMemoryRecord, searchMemory, upsertMemory } from "./memory.js";
import { loadConfig } from "./indexer.js";
import { loadState, saveProjectMemory } from "./storage.js";

const QUERY_STOPWORDS = new Set([
  "the", "and", "with", "where", "which", "files", "file", "implement", "identify",
  "find", "focus", "code", "first", "data", "flow", "call", "sites", "definitions",
  "between", "into", "from", "that", "this", "these", "those", "prefer", "precisely",
  "answer", "guaranteed", "called"
]);

function normalizeRequestedPaths(paths, root) {
  return toArray(paths)
    .map((value) => String(value))
    .map((value) => (value.startsWith(root) ? value.slice(root.length).replace(/^\/+/, "") : value))
    .filter(Boolean);
}

function normalizeFilters(filters = {}) {
  const codeFirst = Boolean(
    filters.codeFirst ||
    filters.mode === "code-first" ||
    filters.mode === "codeFirst" ||
    filters.type === "code" ||
    filters.type === "code-first" ||
    filters.type === "codeFirst"
  );
  return {
    ...filters,
    codeFirst,
    fileKinds: filters.fileKinds || filters.kinds || (codeFirst ? ["code", "test"] : undefined),
    excludeKinds: filters.excludeKinds || []
  };
}

function analyzeQuery(root, request) {
  const pathHints = normalizeRequestedPaths(request.paths, root);
  const filters = normalizeFilters(request.filters || {});
  const rootName = root.split("/").filter(Boolean).pop()?.toLowerCase() || "";
  const rawText = `${request.task || ""} ${request.objective || ""} ${pathHints.join(" ")} ${toArray(request.changedFiles).join(" ")}`;
  const identifiers = unique([
    ...extractIdentifiers(rawText),
    ...toArray(filters.symbols)
  ]).filter((token) => token.toLowerCase() !== rootName);
  const exactSymbols = identifiers
    .filter((token) => (token.includes("_") || /[a-z][A-Z]/.test(token)))
    .filter((token) => token.toLowerCase() !== rootName)
    .map((token) => token.toLowerCase());
  const termPieces = unique([
    ...tokenizeTerms(rawText),
    ...identifiers.flatMap((token) => splitIdentifierPieces(token))
  ]).filter((term) => term.length > 2 && !QUERY_STOPWORDS.has(term));
  const pathTerms = unique(pathHints.flatMap((hint) => tokenizeTerms(hint)));
  const wantsCalls = /\b(where|called|call(?:\s+sites?)?|invok(?:e|ed)|uses?)\b/i.test(rawText);
  const wantsDefinitions = /\b(definition|define|implementation|implement|class|function|symbol)\b/i.test(rawText);
  const wantsDataFlow = /\b(flow|pipeline|path|between|through|merge|sync|propagat(?:e|es|ion)|pass(?:ed)?|transform|mapping|relationship|connect(?:s|ion)?)\b/i.test(rawText);

  return {
    filters,
    rawText,
    identifiers,
    exactSymbols,
    termPieces,
    pathHints,
    pathTerms,
    wantsCalls,
    wantsDefinitions,
    wantsDataFlow
  };
}

function applyFilters(chunks, filters = {}, changedFiles = []) {
  return chunks.filter((chunk) => {
    if (filters.languages?.length && !filters.languages.includes(chunk.language)) {
      return false;
    }
    if (filters.fileKinds?.length && !filters.fileKinds.includes(chunk.fileKind)) {
      return false;
    }
    if (filters.excludeKinds?.length && filters.excludeKinds.includes(chunk.fileKind)) {
      return false;
    }
    if (filters.pathGlobs?.length && !filters.pathGlobs.some((glob) => chunk.filePath.includes(glob.replace(/\*/g, "")))) {
      return false;
    }
    if (filters.changedOnly && !changedFiles.includes(chunk.filePath)) {
      return false;
    }
    if (filters.symbols?.length && !filters.symbols.some((symbol) => chunk.symbolNames.includes(symbol))) {
      return false;
    }
    return true;
  });
}

function countMatches(terms = [], queries = []) {
  if (!terms.length || !queries.length) {
    return 0;
  }
  const haystack = new Set(terms);
  return queries.reduce((sum, term) => sum + (haystack.has(term) ? 1 : 0), 0);
}

function countIdentifierMatches(names = [], queries = []) {
  if (!names.length || !queries.length) {
    return 0;
  }
  const lowered = names.map((name) => name.toLowerCase());
  let hits = 0;
  for (const query of queries) {
    if (lowered.includes(query)) {
      hits += 2;
    } else if (lowered.some((name) => name.includes(query))) {
      hits += 1;
    }
  }
  return hits;
}

function semanticSimilarity(terms = [], queries = []) {
  if (!terms.length || !queries.length) {
    return 0;
  }
  const overlap = countMatches(terms, queries);
  return overlap ? overlap / Math.max(queries.length, Math.min(terms.length, 12)) : 0;
}

function scoreFile(file, query, request, memoryHits) {
  let score = 0;
  const semanticTerms = file.semanticTerms || [];
  const exactHitCount = countIdentifierMatches(file.symbolNames || [], query.exactSymbols)
    + countIdentifierMatches(file.callNames || [], query.exactSymbols);

  score += countMatches(file.pathTerms, query.termPieces) * 4;
  score += countMatches(file.pathPieces, query.termPieces) * 3;
  score += countMatches(tokenizeTerms((file.imports || []).join(" ")), query.termPieces);
  score += countIdentifierMatches(file.symbolNames || [], query.exactSymbols) * 9;
  score += countIdentifierMatches(file.callNames || [], query.exactSymbols) * 10;
  score += countIdentifierMatches(file.symbolNames || [], query.identifiers.map((item) => item.toLowerCase())) * 5;
  score += countIdentifierMatches(file.callNames || [], query.identifiers.map((item) => item.toLowerCase())) * 6;
  score += Math.round(semanticSimilarity(semanticTerms, query.termPieces) * 20);

  for (const identifier of query.identifiers.map((item) => item.toLowerCase())) {
    if (file.relativePath.toLowerCase().includes(identifier)) {
      score += 8;
    }
  }

  if (query.pathHints.length && query.pathHints.some((hint) => file.relativePath.includes(hint))) {
    score += 12;
  }
  if (request.changedFiles?.includes(file.relativePath)) {
    score += 6;
  }
  if (query.filters.codeFirst) {
    if (file.fileKind === "code") {
      score += 12;
    } else if (file.fileKind === "test") {
      score += 5;
    } else if (file.fileKind === "doc") {
      score -= query.exactSymbols.length || query.wantsCalls || query.wantsDefinitions ? 40 : 16;
    }
  }
  if (query.wantsCalls && (file.callNames || []).length) {
    score += 6;
  }
  if (query.wantsDefinitions && (file.symbolNames || []).length) {
    score += 4;
  }
  if (query.wantsDataFlow && (file.imports || []).length) {
    score += 3;
  }

  const boosted = memoryHits.find((item) => JSON.stringify(item.record.payload).includes(file.relativePath));
  if (boosted) {
    score += Math.round(boosted.score * 2);
  }
  if (query.exactSymbols.length && exactHitCount === 0) {
    score -= 20;
  }
  return { score, exactHitCount };
}

function fileHasExactSignal(filePath, file, fileChunks, query) {
  if (!query.exactSymbols.length) {
    return true;
  }
  return query.exactSymbols.some((symbol) => {
    if (countIdentifierMatches(file?.symbolNames || [], [symbol]) || countIdentifierMatches(file?.callNames || [], [symbol])) {
      return true;
    }
    if ((file?.imports || []).join(" ").toLowerCase().includes(symbol)) {
      return true;
    }
    return fileChunks.some((chunk) => chunk.content.toLowerCase().includes(symbol));
  });
}

function scoreChunk(chunk, query, request, memoryHits, fileScore) {
  let score = fileScore;
  const contentLower = chunk.content.toLowerCase();
  score += countMatches(chunk.terms, query.termPieces) * 5;
  score += countIdentifierMatches(chunk.symbolNames, query.exactSymbols) * 8;
  score += countIdentifierMatches(chunk.callNames || [], query.exactSymbols) * 10;
  score += countIdentifierMatches(chunk.symbolNames, query.identifiers.map((item) => item.toLowerCase())) * 4;
  score += countIdentifierMatches(chunk.callNames || [], query.identifiers.map((item) => item.toLowerCase())) * 5;
  score += Math.round(semanticSimilarity(chunk.semanticTerms || chunk.terms, query.termPieces) * 18);

  for (const term of query.termPieces) {
    if (chunk.filePath.toLowerCase().includes(term)) {
      score += 3;
    }
  }
  for (const symbol of query.exactSymbols) {
    if (contentLower.includes(symbol)) {
      score += 12;
      if (contentLower.includes(`def ${symbol}`) || contentLower.includes(`class ${symbol}`) || contentLower.includes(`function ${symbol}`)) {
        score += 10;
      }
    }
  }
  if (query.wantsCalls && (chunk.callNames || []).length) {
    score += 8;
  }
  if (query.wantsDefinitions && chunk.symbolNames.length) {
    score += 4;
  }
  if (query.wantsDataFlow && chunk.imports?.length) {
    score += 3;
  }

  if (query.pathHints.includes(chunk.filePath)) {
    score += 8;
  }
  if (request.changedFiles?.includes(chunk.filePath)) {
    score += 6;
  }
  if (request.objective && chunk.fileKind === "test" && /test|verify|regression/i.test(request.objective)) {
    score += 3;
  }
  if (query.filters.codeFirst) {
    if (chunk.fileKind === "code") {
      score += 4;
    } else if (chunk.fileKind === "test") {
      score += 2;
    } else if (chunk.fileKind === "doc") {
      score -= 8;
    }
  }

  const boosted = memoryHits.find((item) => JSON.stringify(item.record.payload).includes(chunk.filePath));
  if (boosted) {
    score += Math.round(boosted.score * 2);
  }
  return score;
}

function buildFileSignalMap(state, query) {
  const signals = new Map();
  const addSignal = (filePath, boost) => {
    if (!filePath || !boost) {
      return;
    }
    signals.set(filePath, (signals.get(filePath) || 0) + boost);
  };

  for (const file of state.index.files || []) {
    const exactDefinitionHits = countIdentifierMatches(file.symbolNames || [], query.exactSymbols);
    const exactCallHits = countIdentifierMatches(file.callNames || [], query.exactSymbols);
    const identifierHits = countIdentifierMatches(file.symbolNames || [], query.identifiers.map((value) => value.toLowerCase()))
      + countIdentifierMatches(file.callNames || [], query.identifiers.map((value) => value.toLowerCase()));
    const pathHits = countMatches(file.pathTerms || [], query.termPieces) + countMatches(file.pathPieces || [], query.termPieces);
    const semanticHits = Math.round(semanticSimilarity(file.semanticTerms || [], query.termPieces) * 16);

    addSignal(file.relativePath, pathHits * 4);
    addSignal(file.relativePath, identifierHits * 4);
    addSignal(file.relativePath, semanticHits);
    if (exactDefinitionHits) {
      addSignal(file.relativePath, exactDefinitionHits * (query.wantsDefinitions ? 14 : 9));
    }
    if (exactCallHits) {
      addSignal(file.relativePath, exactCallHits * (query.wantsCalls ? 16 : 10));
    }
  }

  for (const relation of state.index.relations || []) {
    const namePieces = unique([
      relation.normalizedName,
      ...splitIdentifierPieces(relation.name || relation.normalizedName)
    ]).filter(Boolean);
    const exactMatch = query.exactSymbols.includes(relation.normalizedName);
    const semanticMatch = countMatches(namePieces, query.termPieces);

    if (relation.type === "defines" && (exactMatch || semanticMatch)) {
      addSignal(relation.filePath, exactMatch ? (query.wantsDefinitions ? 24 : 14) : semanticMatch * 4);
    }
    if (relation.type === "calls" && (exactMatch || semanticMatch)) {
      addSignal(relation.filePath, exactMatch ? (query.wantsCalls ? 28 : 16) : semanticMatch * 5);
    }
    if (relation.type === "imports" && semanticMatch) {
      addSignal(relation.filePath, semanticMatch * (query.wantsDataFlow ? 6 : 3));
    }
  }

  return signals;
}

function buildRelationHints(state, query, excerpts) {
  const selectedFiles = new Set(excerpts.map((item) => item.sourcePath));
  const hints = [];
  const seen = new Set();

  for (const relation of state.index.relations || []) {
    if (!selectedFiles.has(relation.filePath)) {
      continue;
    }
    const pieces = unique([
      relation.normalizedName,
      ...splitIdentifierPieces(relation.name || relation.normalizedName)
    ]).filter(Boolean);
    const relevant = query.exactSymbols.includes(relation.normalizedName) || countMatches(pieces, query.termPieces) > 0;
    if (!relevant) {
      continue;
    }
    const text = `${relation.filePath}:${relation.line} ${relation.type} ${relation.name}`;
    if (!seen.has(text)) {
      seen.add(text);
      hints.push(text);
    }
    if (hints.length >= 8) {
      break;
    }
  }

  return hints;
}

function buildEvidence(state, query, excerpts) {
  const selectedFiles = new Set(excerpts.map((item) => item.sourcePath));
  const relationMatches = (state.index.relations || []).filter((relation) => {
    if (!selectedFiles.has(relation.filePath)) {
      return false;
    }
    const pieces = unique([
      relation.normalizedName,
      ...splitIdentifierPieces(relation.name || relation.normalizedName)
    ]).filter(Boolean);
    return query.exactSymbols.includes(relation.normalizedName) || countMatches(pieces, query.termPieces) > 0;
  });
  const exactFirst = (left, right) => {
    const leftExact = query.exactSymbols.includes(left.normalizedName) ? 1 : 0;
    const rightExact = query.exactSymbols.includes(right.normalizedName) ? 1 : 0;
    return rightExact - leftExact || left.filePath.localeCompare(right.filePath) || left.line - right.line;
  };

  const definitions = relationMatches
    .filter((relation) => relation.type === "defines")
    .sort(exactFirst)
    .slice(0, 12)
    .map((relation) => `${relation.name} -> ${relation.filePath}:${relation.line}`);
  const callSiteRelations = relationMatches
    .filter((relation) => relation.type === "calls")
    .filter((relation) => !query.exactSymbols.length || query.exactSymbols.includes(relation.normalizedName))
    .sort(exactFirst);
  const callSites = (callSiteRelations.length ? callSiteRelations : relationMatches.filter((relation) => relation.type === "calls").sort(exactFirst))
    .slice(0, 16)
    .map((relation) => `${relation.name} -> ${relation.filePath}:${relation.line}`);
  const imports = relationMatches
    .filter((relation) => relation.type === "imports")
    .sort(exactFirst)
    .slice(0, 12)
    .map((relation) => `${relation.name} -> ${relation.filePath}`);

  return {
    definitions,
    callSites,
    imports
  };
}

function buildPathSummary(query, evidence) {
  const summary = [];
  if (query.exactSymbols.length && evidence.callSites.length) {
    const grouped = new Map();
    for (const item of evidence.callSites) {
      const [namePart, location] = item.split(" -> ");
      const [filePath, line] = location.split(":");
      const list = grouped.get(namePart) || { filePath, lines: [] };
      list.lines.push(Number(line));
      grouped.set(namePart, list);
    }
    for (const [name, data] of grouped.entries()) {
      const lines = unique(data.lines.filter(Number.isFinite)).sort((a, b) => a - b);
      summary.push(`${name}: ${lines.length} call site(s) in ${data.filePath} at lines ${lines.join(", ")}`);
    }
  }
  if (evidence.definitions.length) {
    summary.push(`Definitions: ${evidence.definitions.slice(0, 4).join("; ")}`);
  }
  if (evidence.imports.length) {
    summary.push(`Imports: ${evidence.imports.slice(0, 4).join("; ")}`);
  }
  return summary.slice(0, 6);
}

function buildDataFlowSummary(evidence) {
  const flow = [];
  const defs = evidence.definitions.slice(0, 6);
  if (defs.length) {
    flow.push(`Data flow anchors: ${defs.join("; ")}`);
  }
  if (evidence.imports.length) {
    flow.push(`Import wiring: ${evidence.imports.slice(0, 4).join("; ")}`);
  }
  return flow.slice(0, 3);
}

function buildConfidence(query, evidence, excerpts) {
  const exactDefinitionCount = evidence.definitions.filter((item) =>
    query.exactSymbols.some((symbol) => item.toLowerCase().startsWith(`${symbol} ->`))
  ).length;
  const exactCallCount = evidence.callSites.filter((item) =>
    query.exactSymbols.some((symbol) => item.toLowerCase().startsWith(`${symbol} ->`))
  ).length;
  const groundedFiles = unique(excerpts.map((item) => item.sourcePath)).length;
  const score = exactDefinitionCount * 2 + exactCallCount * 2 + groundedFiles;
  if (score >= 10) {
    return { level: "high", reason: "Exact definitions and call sites were found in grounded files." };
  }
  if (score >= 5) {
    return { level: "medium", reason: "Some exact evidence was found, but verification may still help for edge cases." };
  }
  return { level: "low", reason: "The answer depends more on heuristic retrieval than exact relation evidence." };
}

function shortlistFiles(state, filteredChunks, query, request) {
  const fileSignals = buildFileSignalMap(state, query);
  const filesByPath = new Map((state.index.files || []).map((file) => [file.relativePath, file]));
  const filteredFilePaths = unique(filteredChunks.map((chunk) => chunk.filePath));
  const exactRelationFiles = new Set(
    (state.index.relations || [])
      .filter((relation) =>
        query.exactSymbols.includes(relation.normalizedName) &&
        ((query.wantsCalls && relation.type === "calls") || (query.wantsDefinitions && relation.type === "defines") || relation.type === "imports")
      )
      .map((relation) => relation.filePath)
  );

  const explicitMatches = filteredFilePaths
    .filter((filePath) => fileSignals.has(filePath))
    .sort((left, right) => (fileSignals.get(right) || 0) - (fileSignals.get(left) || 0));

  const codeOnly = query.filters.codeFirst && (query.exactSymbols.length || query.wantsCalls || query.wantsDefinitions);
  const lexicalFallback = filteredFilePaths.filter((filePath) => {
    const file = filesByPath.get(filePath);
    if (codeOnly && file && !["code", "test"].includes(file.fileKind)) {
      return false;
    }
    if (!query.termPieces.length) {
      return true;
    }
    const pathBlob = `${file?.relativePath || ""} ${(file?.pathTerms || []).join(" ")} ${(file?.pathPieces || []).join(" ")}`.toLowerCase();
    return query.termPieces.some((term) => pathBlob.includes(term));
  });

  const chosen = explicitMatches.length
    ? explicitMatches.concat(lexicalFallback.filter((filePath) => !explicitMatches.includes(filePath)).slice(0, 8))
    : lexicalFallback.slice(0, 12);
  const narrowed = exactRelationFiles.size
    ? chosen.filter((filePath) => exactRelationFiles.has(filePath) || explicitMatches.slice(0, 4).includes(filePath))
    : chosen;

  return {
    fileSignals,
    filePaths: new Set(narrowed)
  };
}

function buildSummary(excerpts, request) {
  const lines = [];
  lines.push(`Task: ${request.task}`);
  if (request.objective) {
    lines.push(`Objective: ${request.objective}`);
  }
  lines.push(`Selected ${excerpts.length} excerpts from ${unique(excerpts.map((item) => item.sourcePath)).length} files.`);
  return lines.join(" ");
}

function buildExcerptSummary(chunk) {
  const parts = [];
  if (chunk.symbolNames?.length) {
    parts.push(`symbols: ${unique(chunk.symbolNames).slice(0, 4).join(", ")}`);
  }
  if (chunk.callNames?.length) {
    parts.push(`calls: ${unique(chunk.callNames).slice(0, 4).join(", ")}`);
  }
  if (chunk.imports?.length) {
    parts.push(`imports: ${unique(chunk.imports).slice(0, 3).join(", ")}`);
  }
  if (!parts.length) {
    parts.push(`lines ${chunk.startLine}-${chunk.endLine}`);
  }
  return parts.join(" | ");
}

function findRelevantLineIndexes(chunk, query) {
  const lines = chunk.content.split("\n");
  const terms = unique([
    ...query.exactSymbols,
    ...query.identifiers.map((item) => item.toLowerCase()),
    ...query.termPieces
  ]).filter((term) => term.length > 2);

  const matches = [];
  lines.forEach((line, index) => {
    const lowered = line.toLowerCase();
    if (terms.some((term) => lowered.includes(term))) {
      matches.push(index);
    }
  });
  if (!matches.length && lines.length) {
    matches.push(0);
  }
  return matches;
}

function compressChunkContent(chunk, query) {
  const lines = chunk.content.split("\n");
  if (lines.length <= 14) {
    return { content: chunk.content, compressed: false };
  }

  const relevant = findRelevantLineIndexes(chunk, query);
  const kept = new Set();
  for (const index of relevant.slice(0, 4)) {
    for (let current = Math.max(0, index - 2); current <= Math.min(lines.length - 1, index + 2); current += 1) {
      kept.add(current);
    }
  }

  const selected = [...kept].sort((left, right) => left - right);
  if (!selected.length || selected.length >= lines.length - 2) {
    return { content: chunk.content, compressed: false };
  }

  const compact = [];
  let previous = -1;
  for (const index of selected) {
    if (previous >= 0 && index - previous > 1) {
      compact.push("...");
    }
    compact.push(lines[index]);
    previous = index;
  }

  return {
    content: compact.join("\n"),
    compressed: true
  };
}

function buildRelationshipHints(excerpts) {
  const hints = [];
  const byFile = new Map();
  for (const item of excerpts) {
    byFile.set(item.sourcePath, [...(byFile.get(item.sourcePath) || []), item]);
  }
  for (const [filePath, items] of byFile.entries()) {
    const summary = unique(items.map((item) => item.summary).filter(Boolean)).slice(0, 2).join("; ");
    hints.push(`${filePath}: ${summary}`);
  }
  return hints.slice(0, 6);
}

function buildChecks(excerpts) {
  const languages = unique(excerpts.map((item) => item.language));
  const checks = [];
  if (languages.includes("typescript") || languages.includes("javascript")) {
    checks.push("Run project tests or targeted Node test files covering the touched symbols.");
  }
  if (languages.includes("python")) {
    checks.push("Run focused Python tests for the retrieved modules.");
  }
  if (languages.includes("rust")) {
    checks.push("Run cargo test for the related crate or module.");
  }
  if (!checks.length) {
    checks.push("Run the narrowest available local verification for the affected files.");
  }
  return checks;
}

export function prepareContext(root, request) {
  const config = loadConfig(root, request.configOverrides || {});
  const state = loadState(root, config);
  const query = analyzeQuery(root, request);
  const memoryHits = searchMemory([...state.projectMemory.records, ...state.globalMemory.records], query.termPieces);

  const filteredChunks = applyFilters(state.index.chunks, query.filters, request.changedFiles || []);
  const filesByPath = new Map((state.index.files || []).map((file) => [file.relativePath, file]));
  const shortlist = shortlistFiles(state, filteredChunks, query, request);
  const chunksByFile = new Map();
  for (const chunk of filteredChunks) {
    const list = chunksByFile.get(chunk.filePath) || [];
    list.push(chunk);
    chunksByFile.set(chunk.filePath, list);
  }
  const prefilteredFilePaths = unique(filteredChunks.map((chunk) => chunk.filePath))
    .filter((filePath) => !shortlist.filePaths.size || shortlist.filePaths.has(filePath));
  const rankedFiles = prefilteredFilePaths
    .map((filePath) => {
      const file = filesByPath.get(filePath);
      const base = file ? scoreFile(file, query, request, memoryHits) : { score: 0, exactHitCount: 0 };
      const mentionHits = query.exactSymbols.reduce((sum, symbol) => {
        const fileChunks = chunksByFile.get(filePath) || [];
        return sum + fileChunks.filter((chunk) => chunk.content.toLowerCase().includes(symbol)).length;
      }, 0);
      return {
        filePath,
        file,
        score: base.score + mentionHits * 8 + (shortlist.fileSignals.get(filePath) || 0),
        exactHitCount: base.exactHitCount + mentionHits
      };
    })
    .sort((a, b) => b.score - a.score || a.filePath.localeCompare(b.filePath));

  const exactMatchedFiles = rankedFiles.filter((item) =>
    fileHasExactSignal(item.filePath, item.file, chunksByFile.get(item.filePath) || [], query)
  );
  const topFilePaths = new Set(
    (exactMatchedFiles.length ? exactMatchedFiles : rankedFiles)
      .filter((item) => item.score > 0)
      .slice(0, Math.max(6, Math.min(12, rankedFiles.length)))
      .map((item) => item.filePath)
  );
  const rankedFileScores = new Map(rankedFiles.map((item) => [item.filePath, item.score]));

  const candidates = filteredChunks
    .filter((chunk) => (!shortlist.filePaths.size || shortlist.filePaths.has(chunk.filePath)) && (!topFilePaths.size || topFilePaths.has(chunk.filePath)))
    .map((chunk) => {
      const fileScore = rankedFileScores.get(chunk.filePath) || 0;
      return {
        chunk,
        score: scoreChunk(chunk, query, request, memoryHits, fileScore)
      };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.chunk.filePath.localeCompare(b.chunk.filePath));

  const budget = request.budgetTokens || config.maxPackTokens;
  const excerpts = [];
  const perFileCount = new Map();
  let usedTokens = 0;

  for (const item of candidates) {
    const compact = compressChunkContent(item.chunk, query);
    const summary = buildExcerptSummary(item.chunk);
    const excerptTokens = estimateTokens(summary) + estimateTokens(compact.content) + 20;
    const existingCount = perFileCount.get(item.chunk.filePath) || 0;
    if (existingCount >= 2) {
      continue;
    }
    if (usedTokens + excerptTokens > budget && excerpts.length > 0) {
      continue;
    }
    excerpts.push({
      sourcePath: item.chunk.filePath,
      symbol: item.chunk.symbolNames[0] || null,
      kind: item.chunk.fileKind,
      language: item.chunk.language,
      score: clamp(item.score / 40, 0, 1),
      tokens: estimateTokens(compact.content),
      rawTokens: item.chunk.tokens,
      provenance: `${item.chunk.filePath}:${item.chunk.startLine}-${item.chunk.endLine}`,
      summary,
      compressed: compact.compressed,
      content: compact.content
    });
    perFileCount.set(item.chunk.filePath, existingCount + 1);
    usedTokens += excerptTokens;
    if (usedTokens >= budget) {
      break;
    }
  }

  const pack = {
    summary: buildSummary(excerpts, request),
    excerpts,
    references: excerpts.map((item) => item.provenance),
    evidence: buildEvidence(state, query, excerpts),
    reasoningHints: excerpts.map((item) => `Selected ${item.provenance} with score ${item.score.toFixed(2)}.`),
    relationshipHints: [
      ...buildRelationshipHints(excerpts),
      ...buildRelationHints(state, query, excerpts)
    ].slice(0, 10),
    risks: excerpts.length ? [] : ["No strong grounded excerpts matched the request. Refine the task, paths, or filters."],
    nextChecks: buildChecks(excerpts),
    stats: {
      indexedAt: state.index.indexedAt,
      candidateCount: candidates.length,
      selectedCount: excerpts.length,
      rankedFiles: rankedFiles.slice(0, 10).map((item) => ({ filePath: item.filePath, score: item.score })),
      usedTokens,
      rawTokens: excerpts.reduce((sum, item) => sum + (item.rawTokens || item.tokens), 0),
      estimatedPromptTokens: estimateTokens(JSON.stringify({ request, excerpts }))
    }
  };
  pack.pathSummary = buildPathSummary(query, pack.evidence);
  pack.dataFlowSummary = buildDataFlowSummary(pack.evidence);
  pack.confidence = buildConfidence(query, pack.evidence, excerpts);

  if (excerpts.length) {
    upsertMemory(state.projectMemory, createMemoryRecord({
      scope: "project",
      kind: "retrieval",
      signal: "prepare_context",
      payload: {
        task: request.task,
        references: pack.references
      },
      weight: 0.6,
      validated: false
    }));
    saveProjectMemory(state.paths, state.projectMemory);
  }

  return pack;
}

export function searchContext(root, request) {
  return prepareContext(root, { ...request, budgetTokens: request.budgetTokens || 1200 });
}

export function inspectSymbol(root, symbolName) {
  const config = loadConfig(root);
  const state = loadState(root, config);
  const lowered = String(symbolName || "").toLowerCase();
  const matches = state.index.chunks
    .filter((chunk) =>
      chunk.symbolNames.some((name) => name.toLowerCase() === lowered || name.toLowerCase().includes(lowered)) ||
      (chunk.callNames || []).some((name) => name.toLowerCase() === lowered || name.toLowerCase().includes(lowered))
    )
    .slice(0, 8)
    .map((chunk) => ({
      filePath: chunk.filePath,
      provenance: `${chunk.filePath}:${chunk.startLine}-${chunk.endLine}`,
      content: chunk.content
    }));

  return {
    symbol: symbolName,
    matches,
    count: matches.length
  };
}
