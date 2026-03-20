import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CONFIG } from "./constants.js";
import { listProjectFiles } from "./filesystem.js";
import { estimateTokens } from "./tokenizer.js";
import { extractSemanticSignals, supportsSemanticExtraction } from "./symbols.js";
import { saveIndex, getStoragePaths } from "./storage.js";
import { nowIso, readJson, sha1, splitIdentifierPieces, tokenizeTerms, unique, writeJson } from "./utils.js";

function chunkContent(content, chunkLines, overlap) {
  const lines = content.split("\n");
  const chunks = [];
  let start = 0;
  while (start < lines.length) {
    const end = Math.min(lines.length, start + chunkLines);
    const text = lines.slice(start, end).join("\n");
    chunks.push({
      startLine: start + 1,
      endLine: end,
      content: text
    });
    if (end === lines.length) {
      break;
    }
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

export function loadConfig(root, overrides = {}) {
  const bootstrap = { ...DEFAULT_CONFIG, root, ...overrides };
  const configPath = getStoragePaths(root, bootstrap).configPath;
  return { ...DEFAULT_CONFIG, ...readJson(configPath, {}), ...overrides };
}

export function initProject(root, projectName = path.basename(root), overrides = {}) {
  const config = { ...DEFAULT_CONFIG, projectName, root, ...overrides };
  const paths = getStoragePaths(root, config);
  writeJson(paths.configPath, config);
  return { config, paths };
}

export function indexProject(root, overrides = {}) {
  const config = { ...loadConfig(root), ...overrides };
  const paths = getStoragePaths(root, config);
  const files = listProjectFiles(root, config);
  const chunks = [];
  const symbols = [];
  const callSites = [];
  const relations = [];
  const indexedFiles = [];

  for (const file of files) {
    const content = fs.readFileSync(file.path, "utf8");
    const fileHash = sha1(content);
    const analyzeCode = (file.fileKind === "code" || file.fileKind === "test") && supportsSemanticExtraction(file.language);
    const extracted = analyzeCode ? extractSemanticSignals(content, file.language) : { symbols: [], calls: [], imports: [] };
    const foundSymbols = extracted.symbols;
    const foundCalls = extracted.calls;
    const imports = extracted.imports;
    const pathTerms = tokenizeTerms(file.relativePath);
    const pathPieces = splitIdentifierPieces(file.relativePath);
    const symbolNames = foundSymbols.map((symbol) => symbol.name);
    const callNames = foundCalls.map((call) => call.name);
    const symbolPieces = foundSymbols.flatMap((symbol) => symbol.termPieces || splitIdentifierPieces(symbol.name));
    const callPieces = foundCalls.flatMap((call) => call.termPieces || splitIdentifierPieces(call.name));
    const importTerms = tokenizeTerms(imports.join(" "));
    const fileChunks = chunkContent(content, config.chunkLines, config.chunkOverlap).map((chunk, index) => {
      const chunkSymbols = foundSymbols.filter((item) => item.line >= chunk.startLine && item.line <= chunk.endLine);
      const chunkCalls = foundCalls.filter((item) => item.line >= chunk.startLine && item.line <= chunk.endLine);
      const chunkTerms = unique([
        ...tokenizeTerms(`${file.relativePath}\n${chunk.content}`),
        ...chunkSymbols.flatMap((item) => splitIdentifierPieces(item.name)),
        ...chunkCalls.flatMap((item) => splitIdentifierPieces(item.name)),
        ...importTerms
      ]);
      return {
        id: sha1(`${file.relativePath}:${index}:${fileHash}`),
        filePath: file.relativePath,
        fileHash,
        language: file.language,
        fileKind: file.fileKind,
        symbolNames: chunkSymbols.map((item) => item.name),
        callNames: chunkCalls.map((item) => item.name),
        imports,
        startLine: chunk.startLine,
        endLine: chunk.endLine,
        content: chunk.content,
        tokens: estimateTokens(chunk.content),
        terms: chunkTerms,
        semanticTerms: unique([
          ...chunkTerms,
          ...chunkSymbols.map((item) => item.name.toLowerCase()),
          ...chunkCalls.map((item) => item.name.toLowerCase())
        ])
      };
    });

    chunks.push(...fileChunks);
    symbols.push(
      ...foundSymbols.map((symbol) => ({
        ...symbol,
        filePath: file.relativePath,
        normalizedName: symbol.name.toLowerCase(),
        termPieces: splitIdentifierPieces(symbol.name)
      }))
    );
    callSites.push(
      ...foundCalls.map((call) => ({
        ...call,
        filePath: file.relativePath,
        normalizedName: call.name.toLowerCase(),
        termPieces: splitIdentifierPieces(call.name)
      }))
    );
    relations.push(
      ...foundSymbols.map((symbol) => ({
        type: "defines",
        name: symbol.name,
        normalizedName: symbol.name.toLowerCase(),
        filePath: file.relativePath,
        line: symbol.line
      })),
      ...foundCalls.map((call) => ({
        type: "calls",
        name: call.name,
        normalizedName: call.name.toLowerCase(),
        filePath: file.relativePath,
        line: call.line
      })),
      ...imports.map((importPath) => ({
        type: "imports",
        name: importPath,
        normalizedName: importPath.toLowerCase(),
        filePath: file.relativePath,
        line: 1
      }))
    );
    indexedFiles.push({
      ...file,
      hash: fileHash,
      pathTerms,
      pathPieces,
      symbolNames,
      callNames,
      imports,
      semanticTerms: unique([
        ...pathTerms,
        ...pathPieces,
        ...symbolNames.map((name) => name.toLowerCase()),
        ...callNames.map((name) => name.toLowerCase()),
        ...symbolPieces,
        ...callPieces,
        ...importTerms
      ])
    });
  }

  const index = {
    version: 3,
    indexedAt: nowIso(),
    files: indexedFiles,
    chunks,
    symbols,
    callSites,
    relations,
    embeddings: []
  };

  saveIndex(paths, index);
  return index;
}
