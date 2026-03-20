import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { indexProject, loadConfig } from "./indexer.js";
import { prepareContext } from "./retriever.js";
import { loadState } from "./storage.js";
import { ensureDir, normalizePath } from "./utils.js";

const MANAGED_START = "<!-- context-intel:auto:start -->";
const MANAGED_END = "<!-- context-intel:auto:end -->";

function runGit(root, args) {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8"
  });
  if (result.status !== 0) {
    return null;
  }
  return result.stdout;
}

function parseGitStatus(output, root) {
  return String(output || "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean)
    .map((line) => line.slice(3).trim())
    .map((filePath) => filePath.replace(/^"+|"+$/g, ""))
    .map((filePath) => normalizePath(root, path.resolve(root, filePath)));
}

export function detectChangedFiles(root) {
  const output = runGit(root, ["status", "--porcelain"]);
  return output === null ? [] : parseGitStatus(output, root);
}

function latestChangedMtime(root, changedFiles) {
  let latest = 0;
  for (const relativePath of changedFiles) {
    try {
      const stats = fs.statSync(path.join(root, relativePath));
      latest = Math.max(latest, stats.mtimeMs);
    } catch {
      latest = Date.now();
    }
  }
  return latest;
}

export function ensureFreshIndex(root, overrides = {}) {
  const config = loadConfig(root, overrides);
  const state = loadState(root, config);
  if (!config.automation?.autoIndexOnToolCall) {
    return state.index;
  }

  const indexedAt = state.index.indexedAt ? Date.parse(state.index.indexedAt) : 0;
  const changedFiles = detectChangedFiles(root);
  const missingIndex = !state.index.indexedAt || !state.index.files?.length || !state.index.chunks?.length;
  const staleIndex = changedFiles.length && latestChangedMtime(root, changedFiles) > indexedAt;

  if (missingIndex || staleIndex) {
    return indexProject(root, overrides);
  }
  return state.index;
}

function defaultTask(request) {
  if (request.task) {
    return request.task;
  }
  if (request.objective) {
    return `Prepare context for: ${request.objective}`;
  }
  return "Prepare grounded context for the current coding task";
}

export function autoContext(root, request = {}) {
  const changedFiles = request.changedFiles?.length ? request.changedFiles : detectChangedFiles(root);
  const filters = {
    type: "code-first",
    mode: "code-first",
    ...(request.filters || {})
  };
  const effectiveRequest = {
    ...request,
    task: defaultTask(request),
    changedFiles,
    filters,
    budgetTokens: request.budgetTokens || request.budget || undefined
  };
  return prepareContext(root, effectiveRequest);
}

function upsertManagedSection(current, block) {
  const managed = `${MANAGED_START}\n${block.trim()}\n${MANAGED_END}`;
  if (!current?.trim()) {
    return `${managed}\n`;
  }
  const pattern = new RegExp(`${MANAGED_START}[\\s\\S]*?${MANAGED_END}`, "m");
  if (pattern.test(current)) {
    return current.replace(pattern, managed);
  }
  return `${current.trimEnd()}\n\n${managed}\n`;
}

function buildInstructionBlock(agent, serverName) {
  const title = agent === "claude" ? "Claude Code" : "Codex CLI";
  return `# Context Intel Automatic Mode (${title})

Use the MCP server \`${serverName}\` automatically for coding tasks.

Rules:
- Before reading multiple files or planning a code change, call \`auto_context\`.
- If the task names a symbol, bug, test, flow, or file, prefer \`auto_context\` before shell reads.
- If \`confidence.level\` is \`high\`, use the returned evidence, pathSummary, and references as the primary working set.
- If exact body verification is still needed, restrict shell reads to the returned files and line ranges.
- After substantial file edits or when the repo changes, call \`auto_context\` again.
- Do not skip the MCP call unless the task is trivial and does not require repository context.`;
}

export function installAutoMode(root, options = {}) {
  const config = loadConfig(root, options.configOverrides || {});
  const files = [];
  const requested = options.agent || "all";
  const targets = requested === "all" ? ["codex", "claude"] : [requested];
  const serverName = options.serverName || "context-intel";

  for (const agent of targets) {
    const fileName = config.automation?.instructionFiles?.[agent];
    if (!fileName) {
      continue;
    }
    const filePath = path.join(root, fileName);
    ensureDir(path.dirname(filePath));
    const current = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
    const updated = upsertManagedSection(current, buildInstructionBlock(agent, serverName));
    fs.writeFileSync(filePath, updated);
    files.push(normalizePath(root, filePath));
  }

  return {
    root,
    installed: files,
    serverName
  };
}

function snapshotFiles(root, config) {
  const state = new Map();
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (config.excludeNames?.includes(entry.name)) {
        continue;
      }
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(absolute);
        continue;
      }
      try {
        const stats = fs.statSync(absolute);
        state.set(normalizePath(root, absolute), `${stats.size}:${stats.mtimeMs}`);
      } catch {
        continue;
      }
    }
  }
  return state;
}

function hasSnapshotChanged(previous, next) {
  if (previous.size !== next.size) {
    return true;
  }
  for (const [key, value] of next.entries()) {
    if (previous.get(key) !== value) {
      return true;
    }
  }
  return false;
}

export async function watchProject(root, overrides = {}, handlers = {}) {
  const config = loadConfig(root, overrides);
  const intervalMs = Number(overrides.watchIntervalMs || config.automation?.watchIntervalMs || 1500);
  const debounceMs = Number(overrides.watchDebounceMs || config.automation?.watchDebounceMs || 800);

  indexProject(root, overrides);
  handlers.onIndex?.({ reason: "startup" });

  let snapshot = snapshotFiles(root, config);
  let pending = false;
  let timer = null;

  const trigger = (reason) => {
    if (pending) {
      return;
    }
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      indexProject(root, overrides);
      handlers.onIndex?.({ reason });
      snapshot = snapshotFiles(root, config);
      pending = false;
    }, debounceMs);
  };

  const interval = setInterval(() => {
    const next = snapshotFiles(root, config);
    if (hasSnapshotChanged(snapshot, next)) {
      handlers.onChange?.();
      trigger("filesystem_change");
    }
  }, intervalMs);

  return await new Promise((resolve) => {
    const stop = () => {
      clearInterval(interval);
      clearTimeout(timer);
      resolve({ stopped: true });
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}
