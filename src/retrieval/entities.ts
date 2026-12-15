import { nameDifference, normalizeCompanyName, normalizedDifference } from "../core/company-names.ts";
import type { BuiltGraph } from "../core/graph.ts";
import { companiesOnRecord, districtsOnRecord, liensOnRecord, parcelsOnRecord, recordedNames } from "../core/queries.ts";
import type { EntityMatch } from "../server/contract.ts";

export interface FoundEntities {
  parcels: EntityMatch[];
  companies: EntityMatch[];
  /** Zoning district codes named in the question, e.g. "CG-2". */
  districts: string[];
  /** Lien IDs and lien holders named in the question. */
  lienReferences: string[];
  /** Company officers named in the question. Without a company, they stand for the companies that list them. */
  officers: string[];
  /** Looks like a parcel but is not in the registry. Never replaced by the nearest real one. */
  unknownParcels: string[];
  /** Ends in LLC, Inc. or similar but matches no company or lien holder. */
  unknownCompanies: string[];
  /** Look like a lien ID or a district code but are not on record. */
  unknownLiens: string[];
  unknownDistricts: string[];
  /** The question with parcel references blanked out, so "PE-2019" is not read as a year. */
  withoutParcels: string;
}

interface Span { start: number; end: number }
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
const unique = <T>(items: T[]) => [...new Set(items)];
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Blanks out text already understood, keeping every position the same. */
function mask(text: string, spans: Span[]): string {
  return spans.reduce((rest, { start, end }) => rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end), text);
}

/** Words that join the items of a list, and words that name its first and last item only. */
const listJoin = "(?:,\\s*(?:and|or)?|and|or|&|/)";
const rangeJoin = "(?:-|to|through|thru|until)";
/** "Compare Parcel A to Parcel D" names two parcels, while "compare parcels A to D" names four. */
const comparison = /\bcompar\w*\b(?![^?.]*\bparcels\b)/i;
const joinsRange = (joiner: string, question: string) =>
  new RegExp(`^\\s*(?:'s)?\\s*${rangeJoin}\\b|^\\s*-`, "i").test(joiner) && !(/^\s*to\b/i.test(joiner) && comparison.test(question));

/** Everything from one item to the other in the order of the registry. Needs both ends to be on record. */
function between<T>(all: T[], first: T | undefined, last: T | undefined): T[] {
  if (!first || !last) return [];
  const [a, b] = [all.indexOf(first), all.indexOf(last)].sort((x, y) => x - y) as [number, number];
  return all.slice(a, b + 1);
}

// Parcels

const squashId = (id: string) => id.toLowerCase().replace(/[\s-]/g, "");

export const streetWords: Record<string, string> = {
  st: "street", ave: "avenue", av: "avenue", rd: "road", ln: "lane", ct: "court", dr: "drive", blvd: "boulevard", pl: "place",
};
const normalizeAddress = (address: string) => address.toLowerCase().replace(/[.,]/g, "").split(/\s+/)
  .map((word) => streetWords[word] ?? word).join(" ");
const streetEnding = "(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Row|Court|Ct|Way|Drive|Dr|Boulevard|Blvd|Plaza|Terrace|Place|Pl)";

/** "PE-1001 until 2019" names one parcel and a year, even where a parcel PE-2019 exists. "PE-2018 and 2019" names two parcels. */
const isYear = (digits: string) => /^(?:19|20)\d\d$/.test(digits);
const readsAsYear = (digits: string, previous: string, joiner: string) => isYear(digits) && (!isYear(previous) || /\buntil\b/i.test(joiner));
const digitsOf = (id: string | undefined) => (id ?? "").replace(/\D/g, "");

interface Reference extends Span { text: string; parcelIds: string[] }

/** IDs such as "PE-1001", also written "pe 1001". Only punctuation and case may differ. */
function idReferences(question: string, parcels: { id: string }[]): Reference[] {
  const prefixes = unique(parcels.map((p) => /^[a-z]+(?=-?\d)/i.exec(p.id)?.[0]).filter((p) => p !== undefined));
  const byId = [...parcels].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  const find = (text: string) => byId.find((p) => squashId(p.id) === squashId(text));
  const found: Reference[] = [];
  for (const prefix of prefixes) {
    const pattern = new RegExp(`(?<![a-z0-9])${escape(prefix)}[-\\s]?\\d+[a-z]?(?:-(?:\\d+|[a-z]{1,2}))*(?![a-z0-9])`, "gi");
    let previous: { end: number; parcel: { id: string } | undefined } | null = null;
    for (const match of question.matchAll(pattern)) {
      // "PE-1001-1003" is a range when both ends exist, while "PE-1001-2" is another parcel.
      const [, start, last] = /^(.*\d)-(\d+)$/.exec(match[0]) ?? [];
      const range = start && last && !find(match[0]) && !readsAsYear(last, digitsOf(start), "-") ? between(byId, find(start), find(prefix + last)) : [];
      // "inspection-PE-1001-2026" is a document about PE-1001.
      const text = match[0].replace(/(?<=\d)-(?:19|20)\d\d$/, "");
      const parcel = find(text);
      const end = match.index + match[0].length;
      found.push({ start: match.index, end, text: text.toUpperCase(), parcelIds: range.length > 0 ? range.map((p) => p.id) : parcel ? [parcel.id] : [] });
      const joiner = previous ? question.slice(previous.end, match.index) : "";
      const inside = previous && /^\s*\S+\s*$/.test(joiner) && joinsRange(joiner, question) ? between(byId, previous.parcel, parcel) : [];
      if (inside.length > 0) found.push({ start: previous!.end, end: match.index, text: match[0], parcelIds: inside.map((p) => p.id) });
      previous = continueIds(question, prefix, match.index, end, parcel);
    }
  }

  /** The rest of "PE-1001, 1002 and 1003", where the prefix is written once. */
  function continueIds(text: string, prefix: string, listStart: number, from: number, first: { id: string } | undefined) {
    const next = new RegExp(`^((?:'s)?\\s*(?:${listJoin}|${rangeJoin})\\s*)(\\d+)(?![\\w-]|[,.]\\d|\\s+(?:sq|square|feet|units?|percent|dollars)\\b|%)`, "i");
    let [end, previous] = [from, first];
    for (let match = next.exec(text.slice(end)); match; match = next.exec(text.slice(end))) {
      const [whole, joiner, digits] = match as unknown as [string, string, string];
      if (readsAsYear(digits, digitsOf(first?.id), joiner) && !/\bparcels\W+$/i.test(text.slice(0, listStart))) break;
      const parcel = find(prefix + digits);
      // An unknown number is a parcel only if it is written like one and cannot be a year.
      if (!parcel && (digits.length !== digitsOf(first?.id).length || isYear(digits))) break;
      const start = end + joiner.length;
      end += whole.length;
      // An unknown end of a range is reported. The known parcels in between are not guessed at.
      found.push({
        start, end, text: `${prefix}-${digits}`.toUpperCase(),
        parcelIds: !parcel ? [] : joinsRange(joiner, text) ? between(byId, previous, parcel).map((p) => p.id) : [parcel.id],
      });
      previous = parcel;
    }
    return { end, parcel: previous };
  }
  return found;
}

/** Street addresses. An unknown number on a known street is an unknown parcel, not the neighbor. */
function addressReferences(question: string, parcels: { id: string; address: string }[]): Reference[] {
  const known = parcels.map((p) => ({ id: p.id, address: normalizeAddress(p.address) }));
  const streets = unique(known.map((p) => p.address.replace(/^\S+\s/, "")));
  const abbreviations = (word: string) =>
    [word, ...Object.keys(streetWords).filter((short) => streetWords[short] === word).map((short) => `${short}\\b\\.?`)].join("|");
  const knownStreets = streets.map((street) => street.split(" ").map((word) => `(?:${abbreviations(word)})`).join("\\s+"));
  const number = "(?<![\\w-])\\d+(?:-\\d+)?[a-z]?\\s+";
  const patterns = [
    ...knownStreets.map((street) => new RegExp(`${number}${street}\\b`, "gi")),
    new RegExp(`${number}(?:[A-Z][a-z]+\\s+){1,3}${streetEnding}\\b`, "g"),
  ];
  const found: Reference[] = [];
  for (const match of patterns.flatMap((pattern) => [...question.matchAll(pattern)])) {
    const span = { start: match.index, end: match.index + match[0].length };
    if (found.some((f) => overlaps(f, span))) continue;
    const address = normalizeAddress(match[0]);
    found.push({ ...span, text: match[0], parcelIds: known.filter((p) => p.address === address).map((p) => p.id) });
  }
  return found;
}

/** "Parcel A", "parcels B and C", "Parcel no. 7". */
function labelReferences(question: string, parcels: { id: string; label: string }[], districts: string[]): Reference[] {
  const found: Reference[] = [];
  for (const { id, label } of parcels) {
    if (/^parcel \S$/i.test(label)) continue;
    for (const match of question.matchAll(new RegExp(`(?<!\\w)${escape(label)}(?!\\w)`, "gi"))) {
      found.push({ start: match.index, end: match.index + match[0].length, text: match[0], parcelIds: [id] });
    }
  }
  const allCaps = question === question.toUpperCase();
  const name = `(?:[A-Za-z]|${allCaps ? "" : "[A-Z]{2}|"}[A-Za-z]{0,4}-?\\d+[A-Za-z]?)`;
  // Not followed by more of the same word, except in "A-C", where the hyphen joins two parcels.
  const ends = "(?!\\w|-(?![A-Za-z](?![\\w-])))";
  const noun = "[Pp](?:arcels?|ARCELS?)";
  // "Lot" and "site" also start ordinary phrases, so only a single capital letter after them names a parcel.
  const otherNoun = "(?:[Ll]ots?|[Ss]ites?|[Pp]ropert(?:y|ies))";
  const joiners = `(?:'s)?\\s*(?:${listJoin}|${rangeJoin})\\s*`;
  const lists = new RegExp(`\\b(?:${noun}\\s+(?:(?:no\\.?|number|id|#)\\s*)?|${otherNoun}\\s+(?=[A-Z](?![\\w'])))(${name}${ends}(?:${joiners}(?:(?:parcel|lot|site|property)\\s+)?${name}${ends})*)`, "g");
  const inOrder = [...parcels].sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true }));
  for (const list of question.matchAll(lists)) {
    const listStart = list.index + list[0].length - list[1]!.length;
    const determined = /\b(the|this|that|a|each|every|any|which)\s+$/i.test(question.slice(0, list.index));
    let first = true;
    const isPlural = /^\w+s\b/i.test(list[0]);
    let previous: { end: number; text: string; parcel: (typeof parcels)[number] | undefined } | null = null;
    for (const item of list[1]!.matchAll(new RegExp(`(?<![\\w'])${name}${ends}`, "g"))) {
      const text = item[0];
      const start = listStart + item.index;
      const next = question.slice(start + text.length);
      // "a" and "I" are also words: "is the parcel a warehouse", "Parcel B and I want".
      const isWord = text === "a" || /^i$/i.test(text);
      const namesParcel = !isWord || (first
        ? !determined && !(/^i$/i.test(text) && /^(?:'|\s+[a-z])/.test(next))
        : /^\s*(?:[?.,;:]|$|and\b|or\b)/.test(next));
      first = false;
      if (!namesParcel || districts.includes(text.toUpperCase())) continue;
      const gap = previous ? question.slice(previous.end, start) : "";
      if (previous && !/(?:parcel|lot|site|property)\s+$/i.test(gap) && readsAsYear(text, previous.text, gap)
        && !(isPlural && /^\d{4}$/.test(previous.text) && !/\buntil\b/i.test(gap))) continue;
      const label = `parcel ${text}`.toLowerCase();
      const parcel = inOrder.find((p) => p.label.toLowerCase() === label || squashId(p.id) === squashId(text));
      // "Parcels A to F" covers B to E as well.
      const joiner: string = gap.replace(/(?:parcel|lot|site|property)\s+$/i, "");
      const isRange = joinsRange(joiner, question);
      found.push({
        start, end: start + text.length, text: `Parcel ${text.toUpperCase()}`,
        parcelIds: !parcel ? [] : isRange && previous ? between(inOrder, previous.parcel, parcel).map((p) => p.id) : [parcel.id],
      });
      previous = { end: start + text.length, text, parcel };
    }
  }
  return found;
}

// Companies

const endsLikeCompany = /\b(?:[A-Z][\w'’&.-]*,?\s+)+(?:LLC|L\.L\.C\.?|LP|L\.P\.|LLP|Inc|Incorporated|Ltd|Corp|Corporation)\b/g;
const legalForm = /^,?\s+(?:LLC|L\.L\.C\.?|LP|L\.P\.|LLP|Inc|Incorporated|Ltd|Corp|Corporation)\b/i;
/** A question starts with a capital letter too, so "Does Acme LLC" is about "Acme LLC". */
const openingWords = /^(?:(?:and|are|can|could|did|do|does|has|have|how|if|is|should|the|was|were|what|when|which|who|whose|will|would)\s+)+/i;

interface NameMatch extends Span { id: string; difference: number }

/** Compares every run of words with every known name, so a name can sit anywhere in the question. */
function nameMatches(question: string, names: { id: string; name: string }[]): NameMatch[] {
  const words = [...question.matchAll(/\S+/g)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const known = names.map(({ id, name }) => ({ id, normalized: normalizeCompanyName(name), length: name.split(/\s+/).length }));
  const longest = Math.max(0, ...known.map((n) => n.length)) + 1;
  const found: NameMatch[] = [];
  for (let first = 0; first < words.length; first++) {
    for (let count = 1; count <= longest && first + count <= words.length; count++) {
      const span = { start: words[first]!.start, end: words[first + count - 1]!.end };
      const text = normalizeCompanyName(question.slice(span.start, span.end).replace(/['’]s?(?=[\s?.,;:!]*$)/, ""));
      for (const { id, normalized, length } of known) {
        const difference = count <= length + 1 ? normalizedDifference(text, normalized) : null;
        if (difference !== null) found.push({ ...span, id, difference });
      }
    }
  }
  // An exact name settles what those words mean. Misspelled names keep every closest candidate.
  return found.filter((m) => !found.some((other) => overlaps(m, other) && other.difference < m.difference));
}

/** Legal names, plus deed spellings that a record ties to the company by ID and that resemble it. */
function companyNames(built: BuiltGraph, companies: { id: string; label: string }[]) {
  const legalName = new Map(companies.map(({ id, label }) => [id, label]));
  const spellings = recordedNames(built).filter(({ companyId, name }) => nameDifference(name, legalName.get(companyId)!) !== null);
  return [...companies.map(({ id, label }) => ({ id, name: label })), ...spellings.map(({ companyId, name }) => ({ id: companyId, name }))];
}

/** "M. Osei", "M Osei" or the surname alone. */
function officersIn(question: string, officers: string[]): string[] {
  const matches = officers.flatMap((officer) => {
    const [surname, ...given] = officer.split(/\s+/).reverse().map((word) => escape(word.replace(/\.$/, "")));
    const find = (initials: string) => new RegExp(`(?<![\\w-])${initials}${surname}(?![\\w-])`).test(question);
    const isFull = find(given.reverse().map((word) => `${word}\\.?\\s*`).join(""));
    return isFull || find("") ? [{ officer, surname, isFull }] : [];
  });
  // "V. A. Nakamura" is one person, not everyone called Nakamura.
  const full = new Set(matches.filter((m) => m.isFull).map((m) => m.surname));
  return matches.filter((m) => m.isFull || !full.has(m.surname)).map((m) => m.officer);
}

/** Codes written like those on record but not among them, e.g. "LIEN-009". */
function unknownCodes(question: string, known: string[], shape: string): string[] {
  const prefixes = unique(known.map((code) => /^[a-z]+(?=-?\d)/i.exec(code)?.[0]).filter((p) => p !== undefined)).map(escape);
  if (prefixes.length === 0) return [];
  const found = [...question.matchAll(new RegExp(`(?<![\\w-])(?:${prefixes.join("|")})${shape}(?![\\w-])`, "gi"))].map((m) => m[0]);
  return found.filter((code) => !known.some((k) => squashId(k) === squashId(code))).map((code) => code.toUpperCase());
}

/** A code of another family counts as a district only next to a word about zoning: "SG-1" may be a soil probe. */
const namedDistrict = /\b(?:zon\w*|rezon\w*|districts?|allow\w*|permit\w*|prohibit\w*)\b[^.?]{0,15}?\b([A-Z]{1,3}-\d{1,2}[A-Z]?)(?![\w-])|(?<![\w-])([A-Z]{1,3}-\d{1,2}[A-Z]?)\s+(?:zon\w*|districts?)\b/g;

export function findEntities(built: BuiltGraph, questionText: string): FoundEntities {
  const question = questionText.normalize("NFKC").replace(/[‐‑–—]/g, "-").replace(/’/g, "'");
  const parcels = parcelsOnRecord(built);
  const companies = companiesOnRecord(built);
  const districtCodes = districtsOnRecord(built).map(({ id }) => id);
  const liens = liensOnRecord(built);

  const byId = idReferences(question, parcels);
  // "425 Willow Street LP" is the company that owns 425 Willow Street.
  const byAddress = addressReferences(question, parcels).filter((r) => !legalForm.test(question.slice(r.end)));
  const byLabel = labelReferences(mask(question, byId), parcels, districtCodes);
  const references = [...byId, ...byAddress, ...byLabel].sort((a, b) => a.start - b.start);

  // A company can be named after its address: "3 Millrace Court" is not "Millrace Court LLC".
  const withoutParcels = mask(question, references);
  const holderMatches = nameMatches(withoutParcels, unique(liens.map((l) => l.holder)).map((name) => ({ id: name, name })));
  const companyMatches = nameMatches(withoutParcels, companyNames(built, companies)).sort((a, b) => a.start - b.start);
  const named = [...holderMatches, ...companyMatches];
  /** Codes are matched without regard to case, spaces or hyphens: "lien 003" is LIEN-003. */
  const hasCode = (code: string) =>
    new RegExp(`(?<![\\w-])${escape(code).replace(/-/g, "[-\\s]?")}(?![\\w-])`, "i").test(question);
  const officers = officersIn(mask(withoutParcels, named), unique(companies.flatMap((c) => c.officers)));
  const companyIds = named.length > 0 || references.length > 0 ? companyMatches.map((m) => m.id)
    : companies.filter((c) => c.officers.some((officer) => officers.includes(officer))).map((c) => c.id);

  const matched = <T extends { id: string; label: string }>(type: EntityMatch["type"], all: T[], ids: string[]): EntityMatch[] =>
    unique(ids).map((id) => ({ type, id, label: all.find((item) => item.id === id)!.label }));

  return {
    parcels: matched("parcel", parcels, references.flatMap((r) => r.parcelIds)),
    companies: matched("company", companies, companyIds),
    districts: districtCodes.filter(hasCode),
    lienReferences: unique([...liens.map((l) => l.id).filter(hasCode), ...holderMatches.map((m) => m.id)]),
    officers,
    unknownParcels: unique(references.filter((r) => r.parcelIds.length === 0).map((r) => r.text)),
    unknownCompanies: unique([...withoutParcels.matchAll(endsLikeCompany)]
      .filter((m) => !named.some((n) => overlaps(n, { start: m.index, end: m.index + m[0].length })))
      .map((m) => m[0].replace(openingWords, ""))),
    unknownLiens: unique(unknownCodes(withoutParcels, liens.map((l) => l.id), "(?:-\\d+|\\s?\\d{3})")),
    unknownDistricts: unique([
      ...unknownCodes(withoutParcels, districtCodes, "-\\d{1,2}[a-z]?"),
      ...[...withoutParcels.matchAll(namedDistrict)].map((m) => (m[1] ?? m[2])!).filter((code) => !districtCodes.includes(code)),
    ]),
    withoutParcels,
  };
}
