import fs from "node:fs";
import path from "node:path";
import { LANGUAGE_BY_EXTENSION, TEXT_EXTENSIONS } from "./constants.js";
import { matchesGlobLike, normalizePath } from "./utils.js";

function isTextFile(filePath) {
  return TEXT_EXTENSIONS.has(path.extname(filePath).toLowerCase());
}

function shouldSkipDir(name, config) {
  return config.excludeNames.includes(name);
}

export function detectLanguage(filePath) {
  return LANGUAGE_BY_EXTENSION[path.extname(filePath).toLowerCase()] || "unknown";
}

export function detectFileKind(relativePath) {
  const lower = relativePath.toLowerCase();
  if (lower.includes("/test") || lower.includes("/tests/") || /\.test\./.test(lower) || /\.spec\./.test(lower)) {
    return "test";
  }
  if (lower.endsWith(".md") || lower.endsWith(".txt")) {
    return "doc";
  }
  return "code";
}

export function listProjectFiles(root, config) {
  const files = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!shouldSkipDir(entry.name, config)) {
          walk(path.join(currentDir, entry.name));
        }
        continue;
      }

      const abs = path.join(currentDir, entry.name);
      const relative = normalizePath(root, abs);
      if (!isTextFile(abs)) {
        continue;
      }
      if (!matchesGlobLike(relative, config.includeGlobs)) {
        continue;
      }
      const stat = fs.statSync(abs);
      if (stat.size > config.maxFileBytes) {
        continue;
      }

      files.push({
        path: abs,
        relativePath: relative,
        bytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        language: detectLanguage(relative),
        fileKind: detectFileKind(relative)
      });
    }
  }

  walk(root);
  return files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}
