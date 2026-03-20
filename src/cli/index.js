#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { loadExampleTasks, runBenchmark } from "../core/benchmark.js";
import { attachProject, autoPrepare, index, init, installAutoMode, memoryQuery, memorySave, status, watchProject } from "../core/engine.js";
import { inspectSymbol, prepareContext } from "../core/retriever.js";

function parseArgs(argv) {
  const [command = "help", ...rest] = argv;
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      const next = rest[index + 1];
      if (!next || next.startsWith("--")) {
        options[key] = true;
      } else {
        options[key] = next;
        index += 1;
      }
    }
  }
  return { command, options, rest };
}

function print(value) {
  process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`);
}

function usage() {
  print(`context-intel <command>

Commands:
  init [--name project]
  attach [--agent codex|claude|all] [--server-name name]
  index
  watch
  status
  prepare --task "..." [--objective "..."] [--paths file1,file2]
  auto-prepare [--task "..."] [--objective "..."]
  inspect --symbol name
  install-auto [--agent codex|claude|all] [--server-name context-intel]
  memory-query --query text
  memory-save --scope project --kind convention --signal manual --payload '{"note":"..."}'
  benchmark
`);
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  const root = path.resolve(options.root || process.cwd());
  const configOverrides = {
    ...(options["storage-base"] ? { storageBase: options["storage-base"] } : {})
  };

  switch (command) {
    case "init":
      print(init(root, options.name, configOverrides));
      break;
    case "attach":
      print(attachProject(root, {
        agent: options.agent || "codex",
        serverName: options["server-name"],
        projectName: options.name,
        skipIndex: options["skip-index"] === true,
        configOverrides
      }));
      break;
    case "index":
      index(root, configOverrides);
      print(status(root, configOverrides));
      break;
    case "watch":
      await watchProject(root, configOverrides, {
        onIndex: ({ reason }) => print({ watching: true, reason, status: status(root, configOverrides) }),
        onChange: () => print({ watching: true, event: "change_detected" })
      });
      break;
    case "status":
      print(status(root, configOverrides));
      break;
    case "prepare":
      print(prepareContext(root, {
        task: options.task || "Prepare grounded context",
        objective: options.objective || "",
        paths: options.paths ? options.paths.split(",") : [],
        changedFiles: options.changed ? options.changed.split(",") : [],
        budgetTokens: options.budget ? Number(options.budget) : undefined,
        configOverrides,
        filters: {
          languages: options.languages ? options.languages.split(",") : undefined,
          fileKinds: options.fileKinds ? options.fileKinds.split(",") : undefined
        }
      }));
      break;
    case "auto-prepare":
      print(autoPrepare(root, {
        task: options.task || "",
        objective: options.objective || "",
        budgetTokens: options.budget ? Number(options.budget) : undefined,
        configOverrides,
        filters: {
          languages: options.languages ? options.languages.split(",") : undefined,
          fileKinds: options.fileKinds ? options.fileKinds.split(",") : undefined
        }
      }));
      break;
    case "inspect":
      print(inspectSymbol(root, options.symbol));
      break;
    case "install-auto":
      print(installAutoMode(root, {
        agent: options.agent || "all",
        serverName: options["server-name"] || "context-intel",
        configOverrides
      }));
      break;
    case "memory-query":
      print(memoryQuery(root, options.query || "", configOverrides));
      break;
    case "memory-save":
      print(memorySave(root, {
        ...(options.payload ? JSON.parse(options.payload) : {}),
        kind: options.kind,
        signal: options.signal,
        validated: options.validated === "true"
      }, options.scope || "project", configOverrides));
      break;
    case "benchmark":
      print(runBenchmark(root, loadExampleTasks(root)));
      break;
    default:
      usage();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  process.exitCode = 1;
});
