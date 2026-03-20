# Session Progress

Date: 2026-03-20

## Current State

- Project root: `/home/raj/Documents/Personal/context-intel`
- Target repo used for live testing: `/home/raj/Documents/Code/product_plugins`
- Current implementation status:
  - local CLI works
  - stdio MCP server works with Codex
  - external per-repo storage works via `CONTEXT_INTEL_STORAGE_BASE`
  - repo binding works via `CONTEXT_INTEL_ROOT`
  - hashed lightweight embedding cache exists
  - real Codex MCP runs were completed against `product_plugins`

## Important Files

- Core retrieval: `src/core/retriever.js`
- Indexing: `src/core/indexer.js`
- Storage: `src/core/storage.js`
- MCP server: `src/mcp/index.js`
- CLI: `src/cli/index.js`
- Tests: `test/context-intel.test.js`

## Working Commands

### Run tests

```bash
cd /home/raj/Documents/Personal/context-intel
npm test
```

### Rebuild product_plugins index

```bash
cd /home/raj/Documents/Personal/context-intel

node ./src/cli/index.js init \
  --root /home/raj/Documents/Code/product_plugins \
  --storage-base /home/raj/Documents/Personal/context-intel/.stores

node ./src/cli/index.js index \
  --root /home/raj/Documents/Code/product_plugins \
  --storage-base /home/raj/Documents/Personal/context-intel/.stores
```

### Inspect status

```bash
node ./src/cli/index.js status \
  --root /home/raj/Documents/Code/product_plugins \
  --storage-base /home/raj/Documents/Personal/context-intel/.stores
```

### Direct retrieval check

```bash
node ./src/cli/index.js prepare \
  --root /home/raj/Documents/Code/product_plugins \
  --storage-base /home/raj/Documents/Personal/context-intel/.stores \
  --task "Find where track_inference_failure is guaranteed to be called and identify which files implement the shared metadata flow between SharedMetadataDeployment and InferenceDeployment" \
  --objective "prefer code definitions call sites and data flow; code first" \
  --budget 2200
```

### Register MCP for Codex

```bash
codex mcp add context-intel-product \
  --env CONTEXT_INTEL_STORAGE_BASE=/home/raj/Documents/Personal/context-intel/.stores \
  --env CONTEXT_INTEL_ROOT=/home/raj/Documents/Code/product_plugins \
  -- node /home/raj/Documents/Personal/context-intel/src/mcp/index.js
```

### Real Codex run

```bash
codex exec --ephemeral \
  -C /home/raj/Documents/Code/product_plugins \
  --sandbox read-only \
  "Use the context-intel-product MCP server first. Call index_status, then call prepare_context with a code-first filter and answer precisely."
```

## What Was Improved This Session

- Added external storage base support so indexes do not need to live inside the target repo.
- Added split JSON storage for files, chunks, symbols, and vectors.
- Added lightweight hashed embeddings for reranking.
- Added repo-root binding for MCP through environment variables.
- Improved retrieval with:
  - query analysis
  - identifier extraction
  - code-first filter normalization
  - file-first ranking
  - exact symbol gating
  - chunk diversification
  - better symbol-sensitive scoring

## What Still Needs Work

- Retrieval still leaks unrelated files in some long-tail results.
- `prepare_context` is better, but not yet strong enough to keep Codex fully MCP-grounded for hard repo questions.
- Codex still falls back to shell reads for final verification.
- No honest claim can yet be made for:
  - 100% accuracy
  - 0 mistakes
  - guaranteed 70%-80% token reduction

## Next Iteration Priorities

1. Add line-aware symbol indexing so exact call-site chunks outrank unrelated chunks in matching files.
2. Add stronger negative filtering after exact symbol hits are found.
3. Add repo-specific benchmark tasks based on `product_plugins`.
4. Add evaluation that compares:
   - MCP-only answerability
   - shell fallback frequency
   - estimated token size vs naive repo reads
5. Rerun live Codex MCP sessions after each retrieval change.

## Last Known Good Observations

- `npm test` passed after the latest retrieval changes.
- Best recent direct `prepare` output centered on:
  - `product_plugins/products/common/services/inference/ros_stream_policy.py`
  - `product_plugins/products/common/services/inference/utils/metadata_utils.py`
  - `product_plugins/products/common/services/inference/utils/deployment_utils.py`
- Real Codex MCP integration was functional, but not yet sufficiently precise to avoid shell fallback.
