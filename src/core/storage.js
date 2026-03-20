import path from "node:path";
import { decayMemory } from "./memory.js";
import { ensureDir, readJson, sha1, slugify, writeJson } from "./utils.js";

export function getStoragePaths(root, config) {
  const externalBase = process.env.CONTEXT_INTEL_STORAGE_BASE || config.storageBase || null;
  const storageRoot = externalBase
    ? path.join(externalBase, `${slugify(config.projectName || path.basename(root))}-${sha1(root).slice(0, 8)}`)
    : path.join(root, config.storageDir);
  return {
    storageRoot,
    configPath: path.join(storageRoot, "config.json"),
    indexPath: path.join(storageRoot, "index.json"),
    filesPath: path.join(storageRoot, "files.json"),
    chunksPath: path.join(storageRoot, "chunks.json"),
    symbolsPath: path.join(storageRoot, "symbols.json"),
    callSitesPath: path.join(storageRoot, "calls.json"),
    relationsPath: path.join(storageRoot, "relations.json"),
    vectorsPath: path.join(storageRoot, "vectors.json"),
    projectMemoryPath: path.join(storageRoot, "memory.project.json"),
    benchmarkPath: path.join(storageRoot, "benchmark.json"),
    globalMemoryPath: path.join(process.env.HOME || root, ".context-intel", "memory.global.json")
  };
}

export function loadState(root, config) {
  const paths = getStoragePaths(root, config);
  ensureDir(paths.storageRoot);
  const splitFiles = readJson(paths.filesPath, null);
  const splitChunks = readJson(paths.chunksPath, null);
  const splitSymbols = readJson(paths.symbolsPath, null);
  const splitCallSites = readJson(paths.callSitesPath, null);
  const splitRelations = readJson(paths.relationsPath, null);
  const splitVectors = readJson(paths.vectorsPath, { version: 1, embeddings: [] });
  const metadataIndex = readJson(paths.indexPath, { version: 1, indexedAt: null });
  const index = splitFiles && splitChunks && splitSymbols
    ? {
        version: splitFiles.version || metadataIndex.version || 2,
        indexedAt: splitFiles.indexedAt || metadataIndex.indexedAt,
        files: splitFiles.files || [],
        chunks: splitChunks.chunks || [],
        symbols: splitSymbols.symbols || [],
        callSites: splitCallSites?.callSites || [],
        relations: splitRelations?.relations || [],
        embeddings: splitVectors.embeddings || []
      }
    : {
        ...metadataIndex,
        files: metadataIndex.files || [],
        chunks: metadataIndex.chunks || [],
        symbols: metadataIndex.symbols || [],
        callSites: metadataIndex.callSites || [],
        relations: metadataIndex.relations || [],
        embeddings: metadataIndex.embeddings || []
      };
  const projectMemory = decayMemory(readJson(paths.projectMemoryPath, { records: [] }));
  const globalMemory = decayMemory(readJson(paths.globalMemoryPath, { records: [] }));

  return {
    paths,
    index,
    projectMemory,
    globalMemory,
    benchmark: readJson(paths.benchmarkPath, { runs: [] })
  };
}

export function saveIndex(paths, index) {
  writeJson(paths.indexPath, {
    version: index.version,
    indexedAt: index.indexedAt,
    stats: {
      files: index.files?.length || 0,
      chunks: index.chunks?.length || 0,
      symbols: index.symbols?.length || 0,
      callSites: index.callSites?.length || 0,
      relations: index.relations?.length || 0
    }
  });
  writeJson(paths.filesPath, { version: index.version, indexedAt: index.indexedAt, files: index.files || [] });
  writeJson(paths.chunksPath, { version: index.version, indexedAt: index.indexedAt, chunks: index.chunks || [] });
  writeJson(paths.symbolsPath, { version: index.version, indexedAt: index.indexedAt, symbols: index.symbols || [] });
  writeJson(paths.callSitesPath, { version: index.version, indexedAt: index.indexedAt, callSites: index.callSites || [] });
  writeJson(paths.relationsPath, { version: index.version, indexedAt: index.indexedAt, relations: index.relations || [] });
  writeJson(paths.vectorsPath, { version: index.version, indexedAt: index.indexedAt, embeddings: index.embeddings || [] });
}

export function saveProjectMemory(paths, memory) {
  writeJson(paths.projectMemoryPath, memory);
}

export function saveGlobalMemory(paths, memory) {
  writeJson(paths.globalMemoryPath, memory);
}

export function saveBenchmark(paths, benchmark) {
  writeJson(paths.benchmarkPath, benchmark);
}
