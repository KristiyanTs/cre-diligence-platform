import type { PropertySummary, PropertyListRequest, PropertyPage, PropertyRow, ProblemKind, ProblemLevel } from "./contract.ts";
import { problemKinds } from "./contract.ts";
import { streetWords } from "../retrieval/entities.ts";
import { problemsOf, totalOwed } from "../components/property-wording.ts";

// The first screen: every property in one line, with the counts, filters and search over them.

/** These can stop a purchase. The other kinds have to be cleared up before one. */
const serious: (ProblemKind | null)[] = ["debt", "split", "ban"];

export function propertyRow(property: PropertySummary): PropertyRow {
  const problems = problemsOf(property);
  const level: ProblemLevel = problems.some((p) => serious.includes(p.kind)) ? 2 : problems.length > 0 ? 1 : 0;
  const { id, label, address, existingUse } = property.parcel;
  return { id, label, address, use: existingUse, owner: property.owners.map((o) => o.name).join(" and ") || null, level, owed: totalOwed(property), problems };
}

export interface PropertyList {
  find(request: PropertyListRequest): PropertyPage;
  /** Among the properties with an open debt. Null when there is none. */
  debts: { count: number; typical: number; most: { id: string; address: string; amount: number } } | null;
}

/** Kinds of building on the street from left to right, each with how serious its property's problems are. */
const streetMix: [use: RegExp, level: ProblemLevel][] = [
  [/^offices/, 0], [/^retail$/, 1], [/warehouse/, 1], [/parking/, 2], [/workshop/, 2], [/^offices/, 1], [/retail and/, 2],
  [/^retail$/, 0], [/warehouse/, 2], [/^offices/, 2], [/workshop/, 1], [/retail and/, 0], [/parking/, 1], [/^retail$/, 2],
];
function chooseStreet(rows: PropertyRow[]): PropertyRow[] {
  const chosen = new Set<PropertyRow>();
  for (const [use, level] of streetMix) {
    const next = rows.find((r) => !chosen.has(r) && r.level === level && use.test(r.use));
    if (next) chosen.add(next);
  }
  return [...chosen];
}

const streetOf = (address: string) => address.replace(/^\S+\s/, "");

export function createPropertyList(rows: PropertyRow[]): PropertyList {
  const byAddress = rows.toSorted((a, b) => streetOf(a.address).localeCompare(streetOf(b.address)) || a.address.localeCompare(b.address, "en", { numeric: true }));
  const sorted: Record<PropertyListRequest["sort"], PropertyRow[]> = {
    problems: rows.toSorted((a, b) => b.level - a.level || b.problems.length - a.problems.length || b.owed - a.owed),
    owed: rows.toSorted((a, b) => b.owed - a.owed), address: byAddress,
  };
  const words = new Map(rows.map((r) => [r.id, `${r.address} ${r.owner ?? ""} ${r.label} ${r.id} ${r.id.replace("-", "")} ${r.id.replace(/^\D+/, "")}`.toLowerCase().split(/[\s,]+/)]));
  const count = (accept: (row: PropertyRow) => boolean) => rows.filter(accept).length;
  const totals = {
    all: rows.length, byLevel: [0, 1, 2].map((level) => count((r) => r.level === level)) as [number, number, number],
    byKind: Object.fromEntries(problemKinds.map((kind) => [kind, count((r) => r.problems.some((p) => p.kind === kind))])) as Record<ProblemKind, number>,
  };
  const street = chooseStreet(rows);
  const owing = sorted.owed.filter((r) => r.owed > 0);
  return {
    find({ text, kind, level, sort, page, size }) {
      const typed = text.toLowerCase().split(/[\s,]+/).map((word) => word.replace(/\.$/, "")).filter(Boolean);
      // "Parcel A" is one property, not every one with a word that starts with "a".
      const label = typed.join(" ");
      const named = rows.some((r) => r.label.toLowerCase() === label);
      const found = sorted[sort].filter((r) => (kind === null || r.problems.some((p) => p.kind === kind)) && (level === null || r.level === level)
        && (named ? r.label.toLowerCase() === label : typed.every((word) => words.get(r.id)!.some((own) => own.startsWith(word) || own === streetWords[word]))));
      return { totals, found: found.length, page, rows: found.slice(page * size, (page + 1) * size), street };
    },
    debts: owing[0] ? { count: owing.length, typical: owing[Math.floor(owing.length / 2)]!.owed, most: { id: owing[0].id, address: owing[0].address, amount: owing[0].owed } } : null,
  };
}
