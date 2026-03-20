<!-- context-intel:auto:start -->
# Context Intel Automatic Mode (Claude Code)

Use the MCP server `context-intel-test` automatically for coding tasks.

Rules:
- Before reading multiple files or planning a code change, call `auto_context`.
- If the task names a symbol, bug, test, flow, or file, prefer `auto_context` before shell reads.
- If `confidence.level` is `high`, use the returned evidence, pathSummary, and references as the primary working set.
- If exact body verification is still needed, restrict shell reads to the returned files and line ranges.
- After substantial file edits or when the repo changes, call `auto_context` again.
- Do not skip the MCP call unless the task is trivial and does not require repository context.
<!-- context-intel:auto:end -->
