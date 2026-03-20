#!/usr/bin/env node
import process from "node:process";
import { MCP_SERVER_INFO } from "../core/constants.js";
import { ensureFreshIndex, tools } from "../core/engine.js";

const root = process.env.CONTEXT_INTEL_ROOT || process.cwd();
let buffer = "";

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

export function toolDefinitions() {
  return [
    {
      name: "auto_context",
      description: "Automatically infer changed files and prepare a grounded context pack for the current coding task.",
      inputSchema: {
        type: "object",
        properties: {
          task: { type: "string" },
          objective: { type: "string" },
          budgetTokens: { type: "number" },
          filters: { type: "object" }
        },
        required: []
      }
    },
    {
      name: "prepare_context",
      description: "Prepare a compact grounded context pack for a coding task.",
      inputSchema: {
        type: "object",
        properties: {
          task: { type: "string" },
          objective: { type: "string" },
          paths: { type: "array", items: { type: "string" } },
          changedFiles: { type: "array", items: { type: "string" } },
          budgetTokens: { type: "number" },
          filters: { type: "object" }
        },
        required: ["task"]
      }
    },
    {
      name: "search_context",
      description: "Search the local index with compact output.",
      inputSchema: {
        type: "object",
        properties: {
          task: { type: "string" },
          objective: { type: "string" },
          filters: { type: "object" }
        },
        required: ["task"]
      }
    },
    {
      name: "inspect_symbol",
      description: "Inspect contexts that mention a symbol.",
      inputSchema: {
        type: "object",
        properties: {
          symbol: { type: "string" }
        },
        required: ["symbol"]
      }
    },
    {
      name: "record_outcome",
      description: "Record a validation or usage outcome into memory.",
      inputSchema: {
        type: "object",
        properties: {
          scope: { type: "string" },
          kind: { type: "string" },
          signal: { type: "string" },
          references: { type: "array", items: { type: "string" } },
          summary: { type: "string" },
          validated: { type: "boolean" }
        }
      }
    },
    {
      name: "memory_query",
      description: "Query project and global memory.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" }
        },
        required: ["query"]
      }
    },
    {
      name: "memory_save",
      description: "Save explicit durable memory.",
      inputSchema: {
        type: "object",
        properties: {
          scope: { type: "string" },
          kind: { type: "string" },
          signal: { type: "string" },
          note: { type: "string" },
          validated: { type: "boolean" }
        }
      }
    },
    {
      name: "index_status",
      description: "Return index and memory status.",
      inputSchema: {
        type: "object",
        properties: {}
      }
    }
  ];
}

function wrapToolResult(result) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(result, null, 2)
      }
    ]
  };
}

async function onMessage(message) {
  if (message.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        protocolVersion: "2024-11-05",
        serverInfo: MCP_SERVER_INFO,
        capabilities: {
          tools: {}
        }
      }
    });
    return;
  }

  if (message.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        tools: toolDefinitions()
      }
    });
    return;
  }

  if (message.method === "tools/call") {
    const name = message.params?.name;
    const input = message.params?.arguments || {};
    if (!tools[name]) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32601, message: `Unknown tool: ${name}` }
      });
      return;
    }
    try {
      if (["auto_context", "prepare_context", "search_context", "inspect_symbol", "index_status"].includes(name)) {
        ensureFreshIndex(root, input.configOverrides || {});
      }
      const result = await tools[name](root, input);
      send({
        jsonrpc: "2.0",
        id: message.id,
        result: wrapToolResult(result)
      });
    } catch (error) {
      send({
        jsonrpc: "2.0",
        id: message.id,
        error: { code: -32000, message: error.message }
      });
    }
    return;
  }

  if (message.id) {
    send({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32601, message: `Unsupported method: ${message.method}` }
    });
  }
}

function consumeBuffer() {
  while (true) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd >= 0) {
      const header = buffer.slice(0, headerEnd);
      const match = header.match(/Content-Length:\s*(\d+)/i);
      if (!match) {
        buffer = buffer.slice(headerEnd + 4);
        continue;
      }
      const length = Number(match[1]);
      const start = headerEnd + 4;
      if (buffer.length < start + length) {
        return;
      }
      const payload = buffer.slice(start, start + length);
      buffer = buffer.slice(start + length);
      onMessage(JSON.parse(payload));
      continue;
    }

    const newlineIndex = buffer.indexOf("\n");
    if (newlineIndex < 0) {
      return;
    }
    const line = buffer.slice(0, newlineIndex).trim();
    buffer = buffer.slice(newlineIndex + 1);
    if (line) {
      onMessage(JSON.parse(line));
    }
  }
}

process.stdin.setEncoding("utf8");
process.stdin.on("readable", () => {
  let chunk = process.stdin.read();
  while (chunk !== null) {
    buffer += chunk;
    chunk = process.stdin.read();
  }
  consumeBuffer();
});
process.stdin.on("end", consumeBuffer);
