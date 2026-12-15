// Finds the dates, amounts, percentages and IDs in a text, in one common form,
// so "1 July 2019" in a claim matches "2019-07-01" in a record.

const monthNames = ["Jan(?:uary)?", "Feb(?:ruary)?", "Mar(?:ch)?", "Apr(?:il)?", "May", "June?", "July?", "Aug(?:ust)?",
  "Sept?(?:ember)?", "Oct(?:ober)?", "Nov(?:ember)?", "Dec(?:ember)?"];
const month = `(${monthNames.join("|")})\\.?`;
const monthNumber = (name: string) => two(monthNames.findIndex((m) => new RegExp(`^${m}$`).test(name)) + 1);
const two = (n: string | number) => String(n).padStart(2, "0");

const day = "(\\d{1,2})(?:st|nd|rd|th)?";
const secondDay = `(?:\\s*(and|to|-)\\s*${day})?`;
const dayFirst = new RegExp(`\\b${day}${secondDay}\\s+${month}(?:,?\\s+(\\d{4}))?\\b`, "g");
const monthFirst = new RegExp(`\\b${month}\\s+${day}\\b${secondDay}(?:,?\\s+(\\d{4}))?\\b`, "g");
const monthOnly = new RegExp(`\\b${month}\\s+(\\d{4})\\b`, "g");

/** Dates without a year become "--07-01". */
function iso(year: string | undefined, monthName: string, first: string, joiner?: string, second?: string): string {
  const one = (d: string) => `${year ?? "-"}-${monthNumber(monthName)}-${two(d)}`;
  return second ? `${one(first)} ${joiner === "-" ? "to" : joiner} ${one(second)}` : one(first);
}

/** Uses plain hyphens and spaces, and writes every date as YYYY-MM-DD. */
export function normalizeText(text: string): string {
  return text.normalize("NFKC").replace(/[‐-―−]/g, "-").replace(/’/g, "'").replace(/\s+/g, " ")
    .replace(dayFirst, (_all, first: string, joiner: string | undefined, second: string | undefined, name: string, year: string | undefined) =>
      iso(year, name, first, joiner, second))
    .replace(monthFirst, (_all, name: string, first: string, joiner: string | undefined, second: string | undefined, year: string | undefined) =>
      iso(year, name, first, joiner, second))
    .replace(monthOnly, (_all, name: string, year: string) => `${year}-${monthNumber(name)}`)
    .replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (_all, m: string, d: string, y: string) => `${y}-${two(m)}-${two(d)}`);
}

export interface Values {
  ids: Set<string>;
  /** Full dates, months ("2019-07"), years, and dates without a year ("--07-01"). */
  dates: Set<string>;
  percentages: Set<number>;
  /** Numbers written as money, or with thousands separators. */
  amounts: Set<number>;
  /** Every number, however it is written. */
  numbers: Set<number>;
}

const multipliers: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };

export function valuesIn(original: string): Values {
  const values: Values = { ids: new Set(), dates: new Set(), percentages: new Set(), amounts: new Set(), numbers: new Set() };
  let text = normalizeText(original);
  /** Removes each match once read, so the year in "ORD-2019-27" is not also read as a date. */
  const take = (pattern: RegExp, read: (groups: string[]) => void) => {
    text = text.replace(pattern, (...groups: string[]) => {
      read(groups);
      return " ";
    });
  };

  take(/\bParcel ([A-Z])\b/g, ([, letter]) => values.ids.add(`PARCEL${letter}`));
  // Codes such as PE-1001, LIEN-001, CG-2 and CG2. One letter needs a hyphen, so "Q3" is not a code.
  take(/(?<![\w-])(?:[A-Z]-|[A-Z][A-Z0-9-]*[A-Z-])\d[A-Z0-9]*(?:-[A-Z0-9]+)*(?![a-z0-9])/g, ([id]) => values.ids.add(id!.replaceAll("-", "")));
  take(/(?<!\d)(?:\d{4}|-)-\d{2}-\d{2}(?!\d)/g, ([date]) => values.dates.add(date!));
  take(/(?<!\d)\d{4}-(?:0[1-9]|1[0-2])(?!\d)/g, ([date]) => values.dates.add(date!));
  take(/(\d+(?:\.\d+)?)\s?(?:%|percent\b|per cent\b)/g, ([, number]) => values.percentages.add(Number(number)));
  take(/(USD\s?|US\$\s?|\$\s?)?(\d+(?:,\d{3})*(?:\.\d+)?)(?:[\s-]?(thousand|million|billion|[kmb])\b)?(\s?(?:dollars|USD)\b)?/gi,
    ([, before, digits, scale, after]) => {
      const isMoney = Boolean(before || after);
      const word = scale?.toLowerCase() ?? "";
      // "5 m" is a length unless it is marked as money.
      const multiplier = word.length > 1 || isMoney ? multipliers[word] ?? 1 : 1;
      const number = Math.round(Number(digits!.replaceAll(",", "")) * multiplier * 100) / 100;
      if (isMoney || digits!.includes(",") || multiplier > 1) values.amounts.add(number);
      else if (/^(?:19|20)\d{2}$/.test(digits!)) values.dates.add(digits!);
      values.numbers.add(number);
    });
  return values;
}

/** True when `known` has this date, or a more exact one that falls within it. */
const dateIsIn = (date: string, known: Set<string>) =>
  [...known].some((k) => (date.startsWith("--") ? k.endsWith(date.slice(1)) : k === date || k.startsWith(`${date}-`)));

/** Values in `claim` that `evidence` does not contain, as short descriptions. */
export function unsupportedValues(claim: Values, evidence: Values): string[] {
  return [
    ...[...claim.ids].filter((id) => !evidence.ids.has(id)).map((id) => `ID or code ${id}`),
    ...[...claim.dates].filter((date) => !dateIsIn(date, evidence.dates)).map((date) => `date ${date}`),
    ...[...claim.percentages].filter((n) => !evidence.percentages.has(n)).map((n) => `percentage ${n}%`),
    ...[...claim.amounts].filter((n) => !evidence.numbers.has(n)).map((n) => `amount ${n.toLocaleString("en-US")}`),
  ];
}
