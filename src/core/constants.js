export const DEFAULT_CONFIG = {
  version: 1,
  projectName: null,
  root: ".",
  storageDir: ".context-intel",
  storageBase: null,
  includeGlobs: ["**/*"],
  excludeNames: [
    ".git",
    "node_modules",
    "dist",
    "build",
    "coverage",
    ".next",
    ".turbo",
    ".context-intel"
  ],
  maxFileBytes: 256000,
  chunkLines: 40,
  chunkOverlap: 8,
  maxPackTokens: 1800,
  automation: {
    autoIndexOnToolCall: true,
    watchIntervalMs: 1500,
    watchDebounceMs: 800,
    instructionFiles: {
      codex: "AGENTS.md",
      claude: "CLAUDE.md"
    }
  },
  qdrant: {
    enabled: false,
    url: null,
    collection: "context_intel"
  }
};

export const TEXT_EXTENSIONS = new Set([
  ".c", ".cc", ".cpp", ".cs", ".css", ".go", ".h", ".hpp", ".html", ".java",
  ".js", ".json", ".jsx", ".mjs", ".md", ".py", ".rb", ".rs", ".scss", ".sh",
  ".sql", ".toml", ".ts", ".tsx", ".txt", ".yaml", ".yml"
]);

export const LANGUAGE_BY_EXTENSION = {
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".ts": "typescript",
  ".tsx": "typescript",
  ".py": "python",
  ".rs": "rust",
  ".go": "go",
  ".java": "java",
  ".json": "json",
  ".md": "markdown",
  ".toml": "toml",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".css": "css",
  ".scss": "scss",
  ".html": "html",
  ".sh": "shell",
  ".sql": "sql",
  ".txt": "text"
};

export const MCP_SERVER_INFO = {
  name: "context-intel",
  version: "0.1.0"
};
