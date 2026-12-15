// Names alone never merge two companies. They only produce candidates for a person to review.

const legalSuffixes = new Set([
  "llc", "lp", "llp", "inc", "incorporated", "ltd", "limited", "co", "company", "corp", "corporation",
]);
const wordForms: Record<string, string> = {
  // "St" can mean saint or street, so both become "st".
  pt: "point", ave: "avenue", hldgs: "holdings", saint: "st", street: "st",
};

export function normalizeCompanyName(name: string): string {
  const words = name.normalize("NFKC").toLowerCase()
    .replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/ limited liability company$/, " llc").replace(/ l l c$/, " llc")
    .split(" ");
  if (words.length > 1 && words[0] === "the") words.shift();
  while (words.length > 1 && legalSuffixes.has(words.at(-1)!)) words.pop();
  return words.map((word) => wordForms[word] ?? word).join(" ");
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

const numerals = (name: string) => name.split(" ").filter((word) => /^(\d+|[ivx]+)$/.test(word)).join(" ");

/**
 * Number of characters that differ, or null when the names are not similar.
 * At most 10% may differ, and numbers must match: "Fund II" and "Fund III" are different companies.
 */
export const nameDifference = (a: string, b: string): number | null => normalizedDifference(normalizeCompanyName(a), normalizeCompanyName(b));

/** The same for names already normalized, to compare thousands of them quickly. */
export function normalizedDifference(x: string, y: string): number | null {
  const allowed = Math.max(x.length, y.length) * 0.1;
  // The lengths alone rule out most pairs, and a name is never closer than they are.
  if (!x || !y || Math.abs(x.length - y.length) > allowed || numerals(x) !== numerals(y)) return null;
  const difference = editDistance(x, y);
  return difference <= allowed ? difference : null;
}
