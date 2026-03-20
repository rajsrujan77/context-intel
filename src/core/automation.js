import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { initProject, indexProject, loadConfig } from "./indexer.js";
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

function scorePack(pack) {
  const confidenceScore = pack.confidence?.level === "high" ? 3 : pack.confidence?.level === "medium" ? 2 : 1;
  const evidenceScore = (pack.evidence?.definitions?.length || 0) + (pack.evidence?.callSites?.length || 0);
  const excerptScore = pack.excerpts?.length || 0;
  const riskPenalty = pack.risks?.length ? 3 : 0;
  return confidenceScore * 20 + evidenceScore * 2 + excerptScore - riskPenalty;
}

function shouldRetry(pack) {
  if (!pack.excerpts?.length) {
    return true;
  }
  if (pack.confidence?.level === "low") {
    return true;
  }
  if ((pack.evidence?.definitions?.length || 0) + (pack.evidence?.callSites?.length || 0) === 0) {
    return true;
  }
  return false;
}

function buildRetryPlans(request, changedFiles) {
  const baseFilters = {
    type: "code-first",
    mode: "code-first",
    ...(request.filters || {})
  };
  const baseBudget = request.budgetTokens || request.budget || undefined;

  return [
    {
      label: "primary",
      request: {
        ...request,
        changedFiles,
        filters: baseFilters,
        budgetTokens: baseBudget
      }
    },
    {
      label: "broadened_files",
      request: {
        ...request,
        changedFiles: [],
        filters: {
          ...baseFilters,
          changedOnly: false
        },
        budgetTokens: baseBudget ? Math.max(baseBudget, Math.round(baseBudget * 1.25)) : undefined
      }
    },
    {
      label: "broadened_scope",
      request: {
        ...request,
        changedFiles: [],
        filters: {
          ...baseFilters,
          fileKinds: undefined,
          excludeKinds: []
        },
        budgetTokens: baseBudget ? Math.max(baseBudget, Math.round(baseBudget * 1.5)) : undefined
      }
    }
  ];
}

export function autoContext(root, request = {}) {
  const changedFiles = request.changedFiles?.length ? request.changedFiles : detectChangedFiles(root);
  const task = defaultTask(request);
  const plans = buildRetryPlans({
    ...request,
    task
  }, changedFiles);

  let bestPack = null;
  const attempts = [];

  for (const plan of plans) {
    const pack = prepareContext(root, plan.request);
    const score = scorePack(pack);
    attempts.push({
      label: plan.label,
      score,
      confidence: pack.confidence?.level || "low",
      excerpts: pack.excerpts?.length || 0,
      evidence: {
        definitions: pack.evidence?.definitions?.length || 0,
        callSites: pack.evidence?.callSites?.length || 0
      }
    });
    if (!bestPack || score > scorePack(bestPack)) {
      bestPack = pack;
    }
    if (!shouldRetry(pack)) {
      break;
    }
  }

  bestPack.refinement = {
    attempted: attempts.length,
    selected: attempts.reduce((best, current) => (current.score > best.score ? current : best), attempts[0]),
    attempts
  };
  if (attempts.length > 1) {
    bestPack.nextChecks = [
      `Context Intel auto-broadened retrieval after a weak first pass and selected the strongest grounded pack from ${attempts.length} attempt(s).`,
      ...bestPack.nextChecks
    ];
  }
  return bestPack;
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
- If the first \`auto_context\` result is weak, use its refinement metadata and the strongest returned pack before broad shell exploration.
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

function buildMcpEnv(root, options = {}) {
  const env = { ...(options.env || process.env) };
  env.CONTEXT_INTEL_ROOT = root;
  if (options.storageBase) {
    env.CONTEXT_INTEL_STORAGE_BASE = options.storageBase;
  }
  return env;
}

function parseMcpList(output, serverName) {
  return String(output || "")
    .split("\n")
    .some((line) => line.trim().startsWith(serverName));
}

export function ensureMcpServer(agent, serverName, root, options = {}) {
  const env = buildMcpEnv(root, options);
  const listArgs = agent === "claude" ? ["mcp", "list"] : ["mcp", "list"];
  const list = spawnSync(agent, listArgs, {
    encoding: "utf8",
    env
  });
  if (list.status === 0 && parseMcpList(`${list.stdout}\n${list.stderr}`, serverName)) {
    return { added: false, serverName, agent };
  }

  const serverPath = options.serverPath || path.resolve(path.dirname(new URL(import.meta.url).pathname), "../mcp/index.js");
  const baseArgs = agent === "claude"
    ? ["mcp", "add", "-s", "local", serverName]
    : ["mcp", "add", serverName];
  const add = spawnSync(agent, [
    ...baseArgs,
    "--env", `CONTEXT_INTEL_ROOT=${root}`,
    ...(options.storageBase ? ["--env", `CONTEXT_INTEL_STORAGE_BASE=${options.storageBase}`] : []),
    "--",
    "node",
    serverPath
  ], {
    encoding: "utf8",
    env
  });

  if (add.status !== 0) {
    throw new Error(`${agent} mcp add failed: ${add.stderr || add.stdout || "unknown error"}`);
  }

  return { added: true, serverName, agent };
}

export function attachProject(root, options = {}) {
  const configOverrides = options.configOverrides || {};
  const projectName = options.projectName || path.basename(root);
  const requested = options.agent || "codex";
  const agents = requested === "all" ? ["codex", "claude"] : [requested];
  const serverName = options.serverName || `context-intel-${projectName.replace(/[^a-zA-Z0-9]+/g, "-").toLowerCase()}`;

  const initResult = initProject(root, projectName, configOverrides);
  const registration = [];
  for (const agent of agents) {
    registration.push(ensureMcpServer(agent, serverName, root, {
      storageBase: configOverrides.storageBase,
      env: options.env,
      serverPath: options.serverPath
    }));
  }
  const installResult = installAutoMode(root, {
    agent: requested === "all" ? "all" : requested,
    serverName,
    configOverrides
  });
  const indexResult = options.skipIndex ? null : indexProject(root, configOverrides);

  return {
    root,
    serverName,
    projectName,
    init: {
      configPath: initResult.paths.configPath
    },
    mcp: registration,
    installed: installResult.installed,
    indexed: indexResult ? {
      files: indexResult.files.length,
      chunks: indexResult.chunks.length,
      symbols: indexResult.symbols.length,
      indexedAt: indexResult.indexedAt
    } : null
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
