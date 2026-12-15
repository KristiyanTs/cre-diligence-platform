import { isIsoDate } from "../core/registry.ts";

/** A time named in the question, as the first and last day it covers. */
export interface DateRange { from: string; to: string; text: string }

export interface QuestionDates {
  ranges: DateRange[];
  /** Years that describe a document, as in "the 2026 inspection". They do not set the as-of date. */
  documentYears: string[];
  /** Times that do not exist, can be read two ways or cannot be read at all. The analyst must restate them. */
  unclear: string[];
}

const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthName = `(?:${months.map((m) => `${m}|${m.slice(0, 3)}${m === "september" ? "|sept" : ""}`).join("|")})\\b\\.?`;
const dayNumber = "\\d{1,2}(?:st|nd|rd|th)?";
const fourDigitYear = "(?:1[89]|20)\\d\\d";
const month = `(?<month>${monthName})`;
const day = `(?<day>${dayNumber})`;
const year = `(?<year>${fourDigitYear})`;
/** "19" or "'19". Read as a year only right after a month. */
const shortYear = "(?<year>'?\\d\\d)(?![\\d:%]|,\\d)";
const documentNoun = "(?:inspections?|reports?|disclosures?|samplings?|surveys?|logs?|documents?|assessments?)";
/** A date of any precision. Only its year is kept. */
const documentDate = `(?<date>(?:${dayNumber}\\s+)?(?:${monthName}\\s+(?:${dayNumber},?\\s+)?)?${year}(?:-\\d\\d-\\d\\d)?)`;
/** Words that can stand between the year and the document, as in "the 2026 soil gas report". */
const describingWord = "(?!(?:the|a|an|and|or|per|by|in|did|was|is|with|does|to|from)\\b)[a-z-]+\\s+";
/** Makes the date of a document a date to look up, as in "when the 2017 inspection was done". */
const atDocument = /\b(?:when|at the time of|as of|on the date of|since|after|before|until|by)\s+(?:the |that |its |our )?$/i;

/** After a number, shows that it counts something and is not a year or a day. */
const countable = "\\s+(?:units?|sq|square|feet|percent|dollars|usd|parcels?|liens?|buildings?)\\b";

const numberWords = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve",
  "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty"];
const amount = `(?<amount>\\d{1,3}|an?|${numberWords.join("|")}|(?:a )?couple(?: of)?)`;
const unit = "(?<unit>day|week|month|quarter|year|decade)";
const seasons = "spring|summer|autumn|fall|winter";
const daysPerUnit: Record<string, number> = { day: 1, week: 7 };
const monthsPerUnit: Record<string, number> = { month: 1, quarter: 3, year: 12, decade: 120 };

const pad = (n: number) => String(n).padStart(2, "0");
const monthNumber = (name: string) => months.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
export const dayBefore = (date: string) => addDays(date, -1);

/** The same day of another month, or that month's last day when it is shorter. */
function addMonths(date: string, count: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + count;
  const [newYear, newMonth] = [Math.floor(index / 12), (((index % 12) + 12) % 12) + 1];
  return `${newYear}-${pad(newMonth)}-${pad(Math.min(d, lastDay(newYear, newMonth)))}`;
}

function move(date: string, unitName: string, count: number): string {
  const name = unitName.toLowerCase();
  return name in daysPerUnit ? addDays(date, count * daysPerUnit[name]!) : addMonths(date, count * monthsPerUnit[name]!);
}

function readAmount(text: string): number {
  const word = text.toLowerCase();
  if (/^\d+$/.test(word)) return Number(word);
  return /couple/.test(word) ? 2 : Math.max(1, numberWords.indexOf(word) + 1);
}

type Span = Pick<DateRange, "from" | "to">;
/** Whole months, from the first day of month `m`. */
const monthSpan = (y: number, m: number, count = 1): Span => {
  const from = `${y}-${pad(m)}-01`;
  return { from, to: dayBefore(addMonths(from, count)) };
};
const yearSpan = (y: number, count = 1): Span => ({ from: `${y}-01-01`, to: `${y + count - 1}-12-31` });

/** The calendar week, month, quarter, year or decade that `date` falls in. */
function periodAround(date: string, unitName: string): Span {
  const [y, m] = date.split("-").map(Number) as [number, number];
  switch (unitName) {
    case "day": return { from: date, to: date };
    case "week": {
      const monday = addDays(date, -((new Date(date).getUTCDay() + 6) % 7));
      return { from: monday, to: addDays(monday, 6) };
    }
    case "month": return monthSpan(y, m);
    case "quarter": return monthSpan(y, m - ((m - 1) % 3), 3);
    case "year": return yearSpan(y);
    default: return yearSpan(y - (y % 10), 10);
  }
}

/** "early 2019", "mid-2019" and "late 2019" are thirds of the year. */
function third({ from, to }: Span, word: string): Span {
  const length = Math.floor((Date.parse(to) - Date.parse(from)) / 86_400_000 / 3);
  if (word === "early") return { from, to: addDays(from, length) };
  return word === "late" ? { from: addDays(to, -length), to } : { from: addDays(from, length), to: addDays(to, -length) };
}

const filler = "(?:(?:the year|the month of|about|around|approximately|roughly|circa|sometime in)\\s+)*";
const edge = /\b(?:the\s+)?(?<edge>start|beginning|end|close)\s+of\s+$/i;
const part = /\b(?:the\s+)?(?<part>early|mid(?:dle of)?|late)(?:\s+part of)?[\s-]+(?:the\s+)?$/i;
const fromThen = new RegExp(`(?:\\b(?:since|from|starting(?: in| on| from)?|beginning(?: in| on)?|on or after|on and after)\\s+(?:the\\s+)?|\\bstarting\\s+)${filler}$`, "i");
const afterThen = new RegExp(`(?:\\b(?:after|following|later than)\\s+(?:the\\s+)?|\\bpost-)${filler}$`, "i");
const beforeThen = new RegExp(`(?:\\b(?:before|prior to|earlier than)\\s+(?:the\\s+)?|\\bpre-)${filler}$`, "i");
const untilThen = new RegExp(`\\b(?:until|till|up to)\\s+(?:the\\s+)?${filler}$`, "i");
const onwards = /^\s*(?:onwards?\b|and (?:later|after|onwards?)\b|or later\b|(?:to|until|till|through|-)\s*(?:the )?(?:date|present|today|now)\b)/i;
const spanJoin = /^\s*(?:to|through|thru|until|till|-)\s*(?:the\s+)?$/i;

/** `closed`: the words already give both ends, as in "from 2015 to 2019" or "in the past year". */
interface Found extends DateRange { start: number; end: number; closed: boolean }

/**
 * Finds every time the question names. Relative times such as "two years ago" count from `today`,
 * the date of the registry extract. A time it cannot read is listed as unclear, never ignored.
 */
export function findDates(question: string, today: string): QuestionDates {
  const found: Found[] = [];
  const documentYears: string[] = [];
  const unclear: { text: string; start: number }[] = [];
  const thisYear = Number(today.slice(0, 4));
  /** "in June and July 2019" names the year once. It is written out for both. */
  const text = question.replace(/[‐‑–—]/g, "-").replace(/’/g, "'").replace(
    new RegExp(`\\b(${dayNumber}\\s+${monthName}|${monthName}\\s+${dayNumber}|${dayNumber}|${monthName})(,? (?:and|or|to|through|until|-) (?:and |on )?)(?=(?:${dayNumber}\\s+)?${monthName}\\s+(?:${dayNumber},?\\s+)?(${fourDigitYear})\\b)`, "gi"),
    (whole: string, first: string, joiner: string, sharedYear: string, at: number, all: string) => {
      // "1 and 2 July 2019" names the month once too.
      const sharedMonth = /[a-z]{3}/i.test(first.replace(/\d+(?:st|nd|rd|th)/i, "")) ? ""
        : ` ${new RegExp(monthName, "i").exec(all.slice(at + whole.length))![0]}`;
      return `${first}${sharedMonth} ${sharedYear}${joiner}`;
    });
  let rest = text;

  type Groups = Record<string, string | undefined>;
  /** Handles every match, then blanks it so a looser pattern cannot read part of it again. */
  function take(pattern: string, handle: (groups: Groups, match: string, start: number) => void) {
    rest = rest.replace(new RegExp(pattern, "gi"), (match: string, ...args: unknown[]) => {
      const groups = typeof args.at(-1) === "object" ? args.pop() as Groups : {};
      handle(groups, match, args.at(-2) as number);
      return " ".repeat(match.length);
    });
  }
  const add = (span: Span, match: string, start: number, closed = false) =>
    found.push({ ...span, text: match.trim(), start, end: start + match.trimEnd().length, closed });
  const reject = (_groups: Groups, match: string, start: number) => unclear.push({ text: match.trim(), start });
  function addDay(y: string, m: number, d: number, match: string, start: number) {
    const date = `${y}-${pad(m)}-${pad(d)}`;
    if (isIsoDate(date)) add({ from: date, to: date }, match, start);
    else reject({}, match, start);
  }
  /** Two digits mean this century, unless that would be in the future. */
  const fullYear = (digits: string) => {
    const short = Number(digits.slice(-2));
    return digits.replace("'", "").length === 4 ? digits : String(short + (2000 + short > thisYear ? 1900 : 2000));
  };
  function addDocument({ date, year: named }: Groups, match: string, start: number) {
    documentYears.push(named!);
    if (atDocument.test(text.slice(0, start))) found.push(...findDates(date!, today).ranges.map((r) => ({ ...r, start, end: start + match.length, closed: false })));
  }

  // A year inside a reference such as ORD-2019-27 or inspection-PE-1001-2026 is not a date.
  take(`(?<![\\w-])(?!(?:mid|pre|post|early|late|${monthName})-)(?:[a-z]+-)+\\d+(?:-\\d+)*`, () => {});
  take(`(?<![\\w-])${documentDate}(?:'s)?\\s+(?:${describingWord}){0,2}${documentNoun}\\b`, addDocument);
  take(`\\b(?:${documentNoun}(?:\\s+(?:from|of|in|on|dated|issued(?: in| on)?))?|inspected (?:in|on))\\s+${documentDate}(?![\\w-])`, addDocument);
  take(`\\b(?<which>last|this)\\s+year's\\s+(?:${describingWord}){0,2}${documentNoun}\\b`, ({ which }) =>
    documentYears.push(String(/last/i.test(which!) ? thisYear - 1 : thisYear)));
  take(`(?:\\b(?:in|for|of)\\s+)?\\b(?:FY\\s?'?\\d{2,4}|fiscal (?:year )?\\d{2,4})\\b`, reject);

  // Where a season starts depends on who is asked.
  take(`\\b(?:${seasons})(?:\\s+of|,)?\\s+${year}\\b`, reject);

  take("(?<![\\d-])(?<year>\\d{4})-(?<month>\\d\\d)-(?<day>\\d\\d)(?![\\d-])", (g, match, at) => addDay(g.year!, Number(g.month), Number(g.day), match, at));
  take("(?<![\\d/])(?<a>\\d{1,4})[/.](?<b>\\d{1,2})[/.](?<c>\\d{2,4})(?![\\d/])", (g, match, at) => {
    const [a, b, c] = [g.a!, g.b!, g.c!];
    if (a.length === 4) addDay(a, Number(b), Number(c), match, at);
    else if (c.length !== 4 || (Number(a) <= 12 && Number(b) <= 12 && a !== b)) reject(g, match, at);
    // Only one of the two numbers can be a month.
    else addDay(c, Math.min(Number(a), Number(b)), Math.max(Number(a), Number(b)), match, at);
  });
  for (const anyYear of [year, shortYear]) {
    for (const pattern of [`\\b${day}(?:\\s+of)?[\\s-]+${month},?[\\s-]+${anyYear}`, `\\b${month}\\s+${day},?\\s+${anyYear}`]) {
      take(`${pattern}(?!\\w|${countable})`, (g, match, at) => addDay(fullYear(g.year!), monthNumber(g.month!), parseInt(g.day!, 10), match, at));
    }
  }
  take(`\\b${month},?(?:\\s+of)?[\\s-]+(?<year>${fourDigitYear}|'\\d\\d)\\b`, (g, match, at) => add(monthSpan(Number(fullYear(g.year!)), monthNumber(g.month!)), match, at));
  take(`(?<![\\d/-])(?<number>0?[1-9]|1[0-2])/${year}(?![\\d/])`, (g, match, at) => add(monthSpan(Number(g.year), Number(g.number)), match, at));
  take(`(?<![\\d-])${year}[-/](?<number>0[1-9]|1[0-2])(?![\\d/-])`, (g, match, at) => add(monthSpan(Number(g.year), Number(g.number)), match, at));

  take(`\\b(?:Q(?<short>[1-4])|(?:the\\s+)?(?<long>first|second|third|fourth|last) quarter)(?:\\s+(?:of|in))?[\\s/-]+${year}\\b`, (g, match, at) => {
    const quarter = g.short ? Number(g.short) : Math.min(4, ["first", "second", "third", "fourth", "last"].indexOf(g.long!.toLowerCase()) + 1);
    add(monthSpan(Number(g.year), quarter * 3 - 2, 3), match, at);
  });
  take(`\\b(?:H(?<short>[12])|(?:the\\s+)?(?<long>first|second|last) half)(?:\\s+(?:of|in))?[\\s/-]+${year}\\b`, (g, match, at) =>
    add(monthSpan(Number(g.year), g.short === "1" || /first/i.test(g.long ?? "") ? 1 : 7, 6), match, at));
  take(`\\b(?<year>(?:1[89]|20)\\d0)'?s\\b`, (g, match, at) => add(yearSpan(Number(g.year), 10), match, at));
  take(`(?<![\\w$])'?(?<digits>[2-9]0)'?s\\b`, (g, match, at) => add(yearSpan(1900 + Number(g.digits), 10), match, at));
  take(`(?<![\\w-])${year}[-/](?<last>${fourDigitYear}|(?:1[3-9]|[2-9]\\d))(?![\\w-])`, (g, match, at) =>
    add({ from: `${g.year}-01-01`, to: `${g.last!.length === 4 ? g.last : g.year!.slice(0, 2) + g.last}-12-31` }, match, at));
  take(`(?<![\\w$,.])(?<!\\d-)${year}(?![\\w-]|,\\d|${countable})`, (g, match, at) => add(yearSpan(Number(g.year)), match, at));
  take(`(?<=\\b(?:in|since|before|after|until|by|from|during)\\s+)'(?<digits>\\d\\d)\\b`, (g, match, at) => add(yearSpan(Number(fullYear(g.digits!))), match, at));

  // Relative to the registry date.
  const addOn = (date: string): Parameters<typeof take>[1] => (_groups, match, at) => add({ from: date, to: date }, match, at);
  take("\\b(?:today|right now|currently|at present|as of now|presently)\\b", addOn(today));
  take("\\byesterday\\b", addOn(dayBefore(today)));
  take("\\btomorrow\\b", addOn(addDays(today, 1)));
  take(`(?<![\\w.,-]|\\band a )${amount}\\s+${unit}s?\\s+(?:ago|back)\\b`, (g, match, at) =>
    addOn(move(today, g.unit!, -readAmount(g.amount!)))(g, match, at));
  take(`\\b(?:last|past|previous)\\s+${amount}\\s+${unit}s?\\b`, (g, match, at) =>
    add({ from: move(today, g.unit!, -readAmount(g.amount!)), to: today }, match, at, true));
  take(`\\bthe (?:past|last) ${unit}\\b|\\bpast (?<short>day|week|month|quarter|year|decade)\\b`, (g, match, at) =>
    add({ from: move(today, (g.unit ?? g.short)!, -1), to: today }, match, at, true));
  take(`\\b(?<which>last|previous|this|the current|next)\\s+${unit}\\b`, (g, match, at) => {
    const step = { next: 1, last: -1, previous: -1 }[g.which!.toLowerCase()] ?? 0;
    add(periodAround(move(today, g.unit!, step), g.unit!.toLowerCase()), match, at);
  });
  take(`\\bnext ${amount}\\s+${unit}s?\\b|\\b(?:in|within)\\s+(?<later>\\d{1,3}|${numberWords.join("|")})\\s+(?<laterUnit>day|week|month|year)s?(?:'| from now\\b|\\s+time\\b)`, (g, match, at) =>
    add({ from: addDays(today, 1), to: move(today, (g.unit ?? g.laterUnit)!, readAmount((g.amount ?? g.later)!)) }, match, at, true));

  // Whatever still looks like a time was not understood.
  const otherMonths = months.filter((m) => m !== "may" && m !== "march").join("|");
  const counted = `(?:a|an|some|many|several|few|and|half|long|time|while|[\\d.]+|${numberWords.join("|")}|(?:day|week|month|quarter|year|decade)s?)`;
  for (const pattern of [
    `\\b(?:${counted}\\s+)*(?:ago|years back)\\b`,
    `\\b(?:last|past|previous|next|coming|recent)\\s+(?:(?:few|several|many|couple of)\\s+)?(?:days?|weeks?|months?|quarters?|years?|decades?|century|centuries|${seasons}|${otherMonths})\\b`,
    "\\b(?:turn of the|this|\\d\\dth) century\\b",
    "\\b(?:twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties)\\b",
    `\\b${counted}\\s+(?:days?|weeks?|months?|years?|decades?)\\s+(?:earlier|later|prior|before|after)\\b`,
    "\\bQ[1-4]\\b",
    `\\b(?:${dayNumber}(?:\\s+of)?\\s+${monthName}|${monthName}\\s+${dayNumber})(?![\\w-]|${countable}|\\s+${documentNoun})`,
    `(?<=\\b(?:in|since|before|after|during|until|by|from|through)\\s+(?:the\\s+)?)(?:${otherMonths}|${seasons})\\b(?!\\s+${documentNoun})`,
  ]) take(pattern, reject);
  // "May" and "March" are also verbs, so without a year they count only when written as names.
  for (const match of rest.matchAll(/\b(?:in|since|before|after|during|until|by|from|through)\s+((?:May|March)\b)/g)) unclear.push({ text: match[1]!, start: match.index });

  return {
    ranges: joinSpans(found.sort((a, b) => a.start - b.start), text).map((f) => inContext(f, text, today)),
    documentYears: [...new Set(documentYears)], unclear: unclear.sort((a, b) => a.start - b.start).map((u) => u.text),
  };
}

/** "Between 2015 and 2019" and "2015 to 2019" are one period, not two dates. */
function joinSpans(found: Found[], text: string): Found[] {
  const joined: Found[] = [];
  for (const next of found) {
    const last = joined.at(-1);
    const between = last ? text.slice(last.end, next.start) : "";
    const isSpan = spanJoin.test(between) || (/^\s*and\s*(?:the\s+)?$/i.test(between) && /\bbetween\s+(?:the\s+)?$/i.test(text.slice(0, last?.start)));
    if (last && isSpan && last.from <= next.to) {
      joined[joined.length - 1] = { ...last, to: next.to, end: next.end, closed: true };
    } else joined.push(next);
  }
  return joined;
}

/** Applies the words around a date: "since 2020" runs to today, "before 2012" means the last day of 2011. */
function inContext(found: Found, text: string, today: string): DateRange {
  let span: Span = { from: found.from, to: found.to };
  let before = text.slice(0, found.start);
  const named = edge.exec(before)?.groups?.edge?.toLowerCase();
  const narrowed = part.exec(before)?.groups?.part?.toLowerCase();
  if (named) {
    const date = named === "start" || named === "beginning" ? span.from : span.to;
    span = { from: date, to: date };
    before = before.replace(edge, "");
  } else if (narrowed && span.from !== span.to) {
    span = third(span, narrowed.slice(0, 3) === "mid" ? "mid" : narrowed);
    before = before.replace(part, "");
  }
  const label = (words: RegExp) => `${words.exec(before)?.[0] ?? ""}${text.slice(before.length, found.end)}`.trim();
  if (!found.closed) {
    if (fromThen.test(before) || onwards.test(text.slice(found.end))) return { from: span.from, to: span.from > today ? span.from : today, text: label(fromThen) };
    if (afterThen.test(before)) {
      const from = addDays(span.to, 1);
      return { from, to: from > today ? from : today, text: label(afterThen) };
    }
  }
  if (beforeThen.test(before)) return { from: dayBefore(span.from), to: dayBefore(span.from), text: label(beforeThen) };
  if (untilThen.test(before)) return { from: dayBefore(span.from), to: span.to, text: label(untilThen) };
  return { ...span, text: text.slice(before.length, found.end).trim() };
}

export interface AsOfChoice {
  /** The date the answer is for. */
  asOf: string;
  /** Every date to look up: the days named, or the first and last day of a period. */
  dates: string[];
  reason: string;
  warnings: string[];
}

/**
 * A date in the question wins, then the date the analyst chose, then the date of the registry extract.
 * Records cannot speak for later dates.
 */
export function chooseAsOf(ranges: DateRange[], registryDate: string, chosenDate: string | null = null): AsOfChoice {
  const past = ranges.filter((r) => r.from <= registryDate);
  const future = ranges.filter((r) => r.from > registryDate);
  const unused = chosenDate && ranges.length > 0 ? ` The chosen date, ${chosenDate}, was not used, because the question names its own.` : "";
  const warnings = future.map((r) =>
    `The question names "${r.text}", which is after ${registryDate}. The records do not cover it, so this answer is as of ${registryDate}.`);
  if (past.length === 0) {
    const asOf = ranges.length === 0 && chosenDate ? chosenDate : registryDate;
    const why = future.length > 0 ? `the latest date the records cover.${unused}`
      : chosenDate ? "the date chosen on the page, because the question names no date." : "the date of the registry extract, because the question names no date.";
    return { asOf, dates: [asOf], reason: `As of ${asOf}, ${why}`, warnings };
  }
  const covered = past.map((r) => ({ ...r, to: r.to < registryDate ? r.to : registryDate }));
  const dates = [...new Set(covered.flatMap((r) => [r.from, r.to]))].sort();
  for (const r of covered.filter((range) => range.from !== range.to)) {
    warnings.push(`"${r.text}" is read as ${r.from} to ${r.to}. Records are shown for its first and last day, and changes of owner, zoning and control are listed with their dates.`);
  }
  const asOf = dates.at(-1)!;
  const names = covered.map((r) => `"${r.text}"`).join(", ");
  return {
    asOf, dates, warnings,
    reason: `As of ${asOf}, taken from the question (${names}${dates.length > 1 ? `; dates checked: ${dates.join(", ")}` : ""}).${unused}`,
  };
}
