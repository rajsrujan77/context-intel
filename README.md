# Context Intel

Offline-first context intelligence for coding agents. It provides:

- A local CLI for indexing, inspection, memory, and benchmarking
- Automatic repo watching and reindexing
- A `stdio` MCP server for Codex CLI and Claude Code
- Deterministic retrieval with metadata filters and compact context packing
- Project and global memory with safe auto-write rules

## Quick Start

```bash
cd context-intel
node ./src/cli/index.js init
node ./src/cli/index.js index
node ./src/cli/index.js install-auto --agent all --server-name context-intel
node ./src/cli/index.js watch
node ./src/mcp/index.js
```

## Codex CLI

```bash
codex mcp add context-intel -- node /home/raj/Documents/Personal/context-intel/src/mcp/index.js
```

Single-call repo setup for Codex:

```bash
cd /path/to/repo
node /home/raj/Documents/Personal/context-intel/src/cli/index.js attach --agent codex
```

To make Codex use context-intel by default in a repo:

```bash
cd /path/to/repo
node /home/raj/Documents/Personal/context-intel/src/cli/index.js init
node /home/raj/Documents/Personal/context-intel/src/cli/index.js install-auto --agent codex --server-name context-intel
```

## Claude Code

```bash
claude mcp add context-intel -- node /home/raj/Documents/Personal/context-intel/src/mcp/index.js
```

To make Claude Code use context-intel by default in a repo:

```bash
cd /path/to/repo
node /home/raj/Documents/Personal/context-intel/src/cli/index.js init
node /home/raj/Documents/Personal/context-intel/src/cli/index.js install-auto --agent claude --server-name context-intel
```

## Automatic Mode

Automatic mode has three pieces:

- `watch`: reindexes the repo when files change
- `auto_context`: infers changed files from git and prepares context without you listing paths
- `auto_context` automatically broadens retrieval if the first pass is weak and returns refinement metadata
- repo-local `AGENTS.md` / `CLAUDE.md`: tells Codex or Claude to call `auto_context` first for coding tasks

## Optional Tooling Roadmap

- SQLite backend for larger indexes
- Qdrant vector backend for large semantic corpora
- Local embedding providers when enabled by config
