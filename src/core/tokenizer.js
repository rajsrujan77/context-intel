export function estimateTokens(text) {
  const source = String(text || "");
  if (!source) {
    return 0;
  }
  return Math.ceil(source.length / 4);
}
