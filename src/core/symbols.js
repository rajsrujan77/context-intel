import { unique } from "./utils.js";

const CALL_KEYWORDS = new Set([
  "if", "for", "while", "switch", "catch", "return", "typeof", "await", "new", "super"
]);

const LANGUAGE_SYMBOL_PATTERNS = {
  javascript: [
    { kind: "function", regex: /\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "function", regex: /\b(?:export\s+)?async\s+function\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "function", regex: /\b(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\(/g },
    { kind: "function", regex: /\b(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?[A-Za-z_][A-Za-z0-9_]*\s*=>/g },
    { kind: "class", regex: /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "const", regex: /\bexport\s+const\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "const", regex: /\b(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g }
  ],
  typescript: [
    { kind: "function", regex: /\bfunction\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "function", regex: /\b(?:export\s+)?async\s+function\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "function", regex: /\b(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?\(/g },
    { kind: "function", regex: /\b(?:export\s+)?const\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:async\s*)?[A-Za-z_][A-Za-z0-9_]*\s*=>/g },
    { kind: "class", regex: /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "type", regex: /\b(?:export\s+)?interface\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "type", regex: /\b(?:export\s+)?type\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g },
    { kind: "const", regex: /\bexport\s+const\s+([A-Za-z_][A-Za-z0-9_]*)/g },
    { kind: "const", regex: /\b(?:const|let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/g }
  ],
  python: [
    { kind: "function", regex: /^\s*(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm },
    { kind: "class", regex: /^\s*class\s+([A-Za-z_][A-Za-z0-9_]*)\b/gm }
  ],
  rust: [
    { kind: "function", regex: /\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:<|\()/g },
    { kind: "struct", regex: /\bstruct\s+([A-Za-z_][A-Za-z0-9_]*)\b/g },
    { kind: "enum", regex: /\benum\s+([A-Za-z_][A-Za-z0-9_]*)\b/g },
    { kind: "trait", regex: /\btrait\s+([A-Za-z_][A-Za-z0-9_]*)\b/g },
    { kind: "impl", regex: /\bimpl\s+(?:<[^>]+>\s*)?([A-Za-z_][A-Za-z0-9_]*)\b/g }
  ],
  go: [
    { kind: "function", regex: /\bfunc\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g },
    { kind: "type", regex: /\btype\s+([A-Za-z_][A-Za-z0-9_]*)\s+(?:struct|interface)\b/g }
  ],
  java: [
    { kind: "class", regex: /\bclass\s+([A-Za-z_][A-Za-z0-9_]*)\b/g },
    { kind: "interface", regex: /\binterface\s+([A-Za-z_][A-Za-z0-9_]*)\b/g },
    { kind: "enum", regex: /\benum\s+([A-Za-z_][A-Za-z0-9_]*)\b/g }
  ]
};

const IMPORT_PATTERNS = {
  javascript: [
    /\bimport\s+.*?from\s+["']([^"']+)["']/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g
  ],
  typescript: [
    /\bimport\s+.*?from\s+["']([^"']+)["']/g,
    /\brequire\(\s*["']([^"']+)["']\s*\)/g
  ],
  python: [
    /^\s*from\s+([A-Za-z0-9_\.]+)\s+import\s+/gm,
    /^\s*import\s+([A-Za-z0-9_\.]+)/gm
  ],
  rust: [
    /\buse\s+([A-Za-z0-9_:]+)/g
  ],
  go: [
    /^\s*import\s+"([^"]+)"/gm
  ],
  java: [
    /^\s*import\s+([A-Za-z0-9_\.]+);/gm
  ]
};

const CALL_PATTERNS = {
  javascript: /\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g,
  typescript: /\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g,
  python: /\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g,
  rust: /\b([A-Za-z_][A-Za-z0-9_\.]*)!(?=\s*[\(\{])|\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g,
  go: /\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g,
  java: /\b([A-Za-z_][A-Za-z0-9_\.]*)\s*\(/g
};

function toUniqueEntries(found, formatter) {
  return unique(found.map(formatter)).map((token) => {
    const parts = token.split(":");
    return { kind: parts[0], name: parts[1], line: Number(parts[2]) };
  });
}

function getLineNumber(content, index) {
  return content.slice(0, index).split("\n").length;
}

function extractWithRegex(content, language) {
  const symbolPatterns = LANGUAGE_SYMBOL_PATTERNS[language] || [];
  const importPatterns = IMPORT_PATTERNS[language] || [];
  const callPattern = CALL_PATTERNS[language];

  const symbolEntries = [];
  for (const pattern of symbolPatterns) {
    for (const match of content.matchAll(pattern.regex)) {
      const index = match.index || 0;
      symbolEntries.push({ kind: pattern.kind, name: match[1], line: getLineNumber(content, index) });
    }
  }

  const callEntries = [];
  if (callPattern) {
    for (const match of content.matchAll(callPattern)) {
      const rawName = match[1] || match[2];
      if (!rawName) {
        continue;
      }
      const index = match.index || 0;
      const line = getLineNumber(content, index);
      for (const name of rawName.split(".").filter(Boolean)) {
        if (CALL_KEYWORDS.has(name)) {
          continue;
        }
        callEntries.push({ name, line });
      }
    }
  }

  const imports = [];
  for (const pattern of importPatterns) {
    for (const match of content.matchAll(pattern)) {
      imports.push(match[1]);
    }
  }

  return {
    symbols: toUniqueEntries(symbolEntries, (item) => `${item.kind}:${item.name}:${item.line}`),
    calls: unique(callEntries.map((item) => `${item.name}:${item.line}`)).map((token) => {
      const [name, line] = token.split(":");
      return { name, line: Number(line) };
    }),
    imports: unique(imports)
  };
}

export function supportsSemanticExtraction(language) {
  return Boolean(LANGUAGE_SYMBOL_PATTERNS[language] || CALL_PATTERNS[language] || IMPORT_PATTERNS[language]);
}

export function extractSemanticSignals(content, language) {
  return extractWithRegex(content, language);
}
