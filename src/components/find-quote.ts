export interface TextRange { start: number; end: number }

/**
 * Finds a quote in page text. PDF text breaks lines in the middle of sentences, so any run of
 * spaces or line breaks matches any other. Returns null rather than a near match.
 */
export function findQuote(text: string, quote: string, from = 0): TextRange | null {
  const words = quote.trim().split(/\s+/).filter(Boolean).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0) return null;
  const pattern = new RegExp(words.join("\\s+"), "g");
  pattern.lastIndex = from;
  const match = pattern.exec(text);
  return match && { start: match.index, end: match.index + match[0].length };
}
