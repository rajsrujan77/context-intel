import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

export function readJson(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(filePath, value) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(value, null, 2));
}

export function sha1(value) {
  return crypto.createHash("sha1").update(value).digest("hex");
}

export function normalizePath(root, filePath) {
  return path.relative(root, filePath).split(path.sep).join("/");
}

export function nowIso() {
  return new Date().toISOString();
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function toArray(value) {
  if (!value) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

export function tokenizeTerms(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
}

export function extractIdentifiers(text) {
  return unique(
    String(text || "")
      .match(/[A-Za-z_][A-Za-z0-9_]*/g) || []
  );
}

export function splitIdentifierPieces(value) {
  return unique(
    String(value || "")
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .split(/[^A-Za-z0-9_]+/)
      .flatMap((part) => part.split(/_/))
      .map((part) => part.toLowerCase())
      .filter(Boolean)
  );
}

export function unique(values) {
  return [...new Set(values)];
}

export function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "project";
}

export function matchesGlobLike(filePath, globs = []) {
  if (!globs.length) {
    return true;
  }
  return globs.some((glob) => {
    if (glob === "**" || glob === "**/*") {
      return true;
    }
    const doubleStarToken = "__DOUBLE_STAR__";
    const singleStarToken = "__SINGLE_STAR__";
    const escaped = glob
      .replace(/\*\*/g, doubleStarToken)
      .replace(/\*/g, singleStarToken)
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(new RegExp(doubleStarToken, "g"), ".*")
      .replace(new RegExp(singleStarToken, "g"), "[^/]*");
    return new RegExp(`^${escaped}$`).test(filePath);
  });
}
