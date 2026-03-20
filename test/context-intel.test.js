import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { attachProject, autoPrepare, index, init, installAutoMode, memorySave, status } from "../src/core/engine.js";
import { inspectSymbol, prepareContext } from "../src/core/retriever.js";
import { loadConfig } from "../src/core/indexer.js";
import { loadState } from "../src/core/storage.js";
import { runBenchmark } from "../src/core/benchmark.js";
import { toolDefinitions } from "../src/mcp/index.js";

function copyFixture(name) {
  const fixtureRoot = path.resolve("test/fixtures", name);
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "context-intel-"));
  fs.cpSync(fixtureRoot, tempRoot, { recursive: true });
  return tempRoot;
}

test("init and index build a usable local index", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  const indexResult = index(root);
  const snapshot = status(root);
  assert.ok(indexResult.files.length >= 3);
  assert.ok(indexResult.relations.length >= 3);
  assert.ok(snapshot.chunks >= 3);
  assert.equal(snapshot.project, "demo");
});

test("prepareContext returns grounded excerpts and provenance", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const pack = prepareContext(root, {
    task: "find add function and tests",
    objective: "ground a bug fix",
    filters: { fileKinds: ["code", "test"] }
  });
  assert.ok(pack.excerpts.length > 0);
  assert.ok(pack.references.some((item) => item.includes("src/math.js")));
  assert.ok(pack.excerpts[0].summary);
});

test("prepareContext honors code-first symbol-oriented retrieval", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const pack = prepareContext(root, {
    task: "Find subtract and safeDivide implementation",
    objective: "prefer code over docs",
    filters: { type: "code", mode: "code-first", symbols: ["subtract", "safeDivide"] },
    budgetTokens: 500
  });
  assert.ok(pack.excerpts.length > 0);
  assert.equal(pack.excerpts[0].sourcePath, "src/math.js");
});

test("prepareContext can retrieve call-site oriented chunks", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const pack = prepareContext(root, {
    task: "Where is safeDivide called",
    objective: "prefer call sites in code",
    filters: { type: "code-first" },
    budgetTokens: 500
  });
  assert.ok(pack.excerpts.some((item) => item.content.includes("safeDivide(")));
  assert.notEqual(pack.excerpts[0].sourcePath, "README.md");
  assert.ok(pack.relationshipHints.some((item) => item.includes("calls safeDivide")));
  assert.ok(pack.evidence.callSites.some((item) => item.includes("safeDivide")));
  assert.ok(pack.confidence.level);
  assert.ok(pack.pathSummary.length > 0);
  assert.ok(pack.dataFlowSummary);
});

test("inspectSymbol can surface call-site matches", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const result = inspectSymbol(root, "safeDivide");
  assert.ok(result.matches.some((item) => item.content.includes("safeDivide(")));
});

test("indexing does not invent symbols or calls for unsupported config formats", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const state = loadState(root, loadConfig(root));
  const configFile = state.index.files.find((file) => file.relativePath === "config/settings.json");
  assert.ok(configFile);
  assert.deepEqual(configFile.symbolNames, []);
  assert.deepEqual(configFile.callNames, []);
});

test("python files index symbols, calls, and imports", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const state = loadState(root, loadConfig(root));
  const pyFile = state.index.files.find((file) => file.relativePath === "py/sample.py");
  assert.ok(pyFile);
  assert.ok(pyFile.symbolNames.includes("Worker"));
  assert.ok(pyFile.symbolNames.includes("helper"));
  assert.ok(pyFile.callNames.includes("sqrt"));
  assert.ok(pyFile.callNames.includes("run"));
  assert.ok(pyFile.imports.includes("os"));
  assert.ok(pyFile.imports.includes("math"));
});

test("memory save persists conventions", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const record = memorySave(root, {
    kind: "convention",
    signal: "manual",
    note: "Prefer focused tests."
  });
  assert.equal(record.kind, "convention");
});

test("benchmark reports token savings against naive context stuffing", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const runs = runBenchmark(root);
  assert.ok(runs[0].savedTokens >= 0);
});

test("prepareContext compresses large chunks while preserving grounding", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);
  const pack = prepareContext(root, {
    task: "Find subtract and safeDivide implementation",
    objective: "prefer code over docs",
    filters: { type: "code-first", symbols: ["subtract", "safeDivide"] },
    budgetTokens: 500
  });
  assert.ok(pack.excerpts.some((item) => item.compressed || item.tokens <= item.rawTokens));
});

test("autoPrepare infers changed files from git and returns a grounded pack", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  spawnSync("git", ["init"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.email", "test@example.com"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["config", "user.name", "Test User"], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["add", "."], { cwd: root, encoding: "utf8" });
  spawnSync("git", ["commit", "-m", "init"], { cwd: root, encoding: "utf8" });
  fs.appendFileSync(path.join(root, "src/math.js"), "\nexport function triple(value) {\n  return value * 3;\n}\n");

  const pack = autoPrepare(root, {
    task: "find the new math helper",
    objective: "prefer changed code",
    budgetTokens: 500
  });

  assert.ok(pack.excerpts.length > 0);
  assert.ok(pack.stats.rankedFiles.some((item) => item.filePath === "src/math.js"));
  assert.ok(pack.refinement);
  assert.ok(pack.refinement.attempted >= 1);
});

test("autoPrepare records refinement attempts when the first pass is weak", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  index(root);

  const pack = autoPrepare(root, {
    task: "relationship pipeline mapping connect transform",
    objective: "find relevant implementation even if the first pass is weak",
    budgetTokens: 500
  });

  assert.ok(pack.refinement);
  assert.ok(pack.refinement.attempted >= 1);
  assert.ok(Array.isArray(pack.refinement.attempts));
  assert.ok(pack.refinement.selected);
});

test("installAutoMode writes managed Codex and Claude instructions", () => {
  const root = copyFixture("demo-repo");
  init(root, "demo");
  const result = installAutoMode(root, { agent: "all", serverName: "context-intel" });
  assert.ok(result.installed.includes("AGENTS.md"));
  assert.ok(result.installed.includes("CLAUDE.md"));
  const agents = fs.readFileSync(path.join(root, "AGENTS.md"), "utf8");
  const claude = fs.readFileSync(path.join(root, "CLAUDE.md"), "utf8");
  assert.match(agents, /auto_context/);
  assert.match(claude, /context-intel/);
});

test("attachProject performs init, MCP registration, install, and indexing in one call", () => {
  const root = copyFixture("demo-repo");
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const result = attachProject(root, {
    agent: "codex",
    serverName: "context-intel-attach-test",
    env: { ...process.env, HOME: tempHome },
    serverPath: path.resolve("src/mcp/index.js"),
    configOverrides: {
      storageBase: path.join(tempHome, ".stores")
    }
  });

  assert.equal(result.serverName, "context-intel-attach-test");
  assert.ok(result.installed.includes("AGENTS.md"));
  assert.ok(result.indexed.files > 0);

  const list = spawnSync("codex", ["mcp", "list"], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(list.status, 0);
  assert.match(list.stdout + list.stderr, /context-intel-attach-test/);
});

test("MCP tool definitions expose the expected surface", () => {
  const names = toolDefinitions().map((tool) => tool.name);
  assert.ok(names.includes("auto_context"));
  assert.ok(names.includes("prepare_context"));
  assert.ok(names.includes("memory_save"));
  assert.ok(names.includes("index_status"));
});

test("Codex and Claude are installed for live MCP testing", () => {
  const codex = spawnSync("codex", ["--version"], { encoding: "utf8" });
  const claude = spawnSync("claude", ["--version"], { encoding: "utf8" });
  assert.equal(codex.status, 0);
  assert.equal(claude.status, 0);
});

test("Codex MCP config can add and inspect the local server in an isolated HOME", () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "codex-home-"));
  const serverPath = path.resolve("src/mcp/index.js");
  const add = spawnSync("codex", ["mcp", "add", "context-intel-test", "--", "node", serverPath], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(add.status, 0);

  const list = spawnSync("codex", ["mcp", "list"], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(list.status, 0);
  assert.match(list.stdout + list.stderr, /context-intel-test/);

  const get = spawnSync("codex", ["mcp", "get", "context-intel-test"], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(get.status, 0);
  assert.match(get.stdout + get.stderr, /context-intel-test/);
});

test("Claude MCP config can add and inspect the local server in an isolated HOME", () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "claude-home-"));
  const serverPath = path.resolve("src/mcp/index.js");
  const add = spawnSync("claude", ["mcp", "add", "-s", "local", "context-intel-test", "--", "node", serverPath], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(add.status, 0);

  const list = spawnSync("claude", ["mcp", "list"], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(list.status, 0);
  assert.match(list.stdout + list.stderr, /context-intel-test/);

  const get = spawnSync("claude", ["mcp", "get", "context-intel-test"], {
    encoding: "utf8",
    env: { ...process.env, HOME: tempHome }
  });
  assert.equal(get.status, 0);
  assert.match(get.stdout + get.stderr, /context-intel-test/);
});
