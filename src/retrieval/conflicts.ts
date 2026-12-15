import { claimsAbout, liensForParcel, zoningOn, type LienFinding } from "../core/queries.ts";
import type { BuiltGraph } from "../core/graph.ts";
import type { Issue, Use } from "../core/registry.ts";
import { deniesLiens } from "../core/text.ts";
import type { Conflict, Fact } from "../server/contract.ts";
import { claimFacts, combine, describePermission, districtFact, lienFact, parcelName, zoningFacts, type FactSet } from "./facts.ts";

// Disagreements between a document and a registry, found by comparing records, not by a model.

/** `facts` holds everything the positions cite. */
export interface ConflictSet extends FactSet { conflicts: Conflict[] }

export const combineConflicts = (sets: ConflictSet[]): ConflictSet =>
  ({ ...combine(sets), conflicts: sets.flatMap((s) => s.conflicts) });

const useList = (uses: Use[]) => uses.map((use) => use.replaceAll("_", " ")).join(" and ");

/** What each use would be under a district, with the facts that show it. */
function consequences(built: BuiltGraph, district: string, uses: Use[], date: string) {
  const results = uses.map((use) => ({ use, result: districtFact(built, district, use, date) }));
  const facts: Fact[] = results.flatMap(({ result }) => (result ? [result.fact] : []));
  const gaps: Issue[] = results.flatMap(({ result }) => result?.gaps ?? []);
  const text = results.map(({ use, result }) =>
    ` There, ${useList([use])} is ${describePermission(result?.data ?? "no_rule")}.`).join("");
  return { text, facts, gaps, permissions: results.map(({ result }) => result?.data ?? "no_rule") };
}

/**
 * Registry zoning against each document's zoning. They are compared on the document's own date,
 * so a rezoning after the document was issued is not a conflict. Documents issued after `asOf` are
 * left out: they say nothing about that date.
 */
export function zoningConflicts(built: BuiltGraph, parcelId: string, uses: Use[], asOf: string): ConflictSet {
  const { data: claims, gaps } = claimsAbout(built, parcelId);
  // A document that states the same district twice disagrees once.
  const stated = claims.flatMap((claim) => (claim.kind === "zoning" && claim.issuedOn <= asOf ? [claim] : []));
  const distinct = [...new Map(stated.map((claim) => [`${claim.docId} ${claim.district}`, claim])).values()];
  const sets = distinct.map((claim): ConflictSet => {
    const registry = zoningOn(built, parcelId, claim.issuedOn).data.map((z) => z.district);
    if (registry.length === 1 && registry[0] === claim.district) return { conflicts: [], facts: [], gaps: [] };

    const stillCurrent = zoningOn(built, parcelId, asOf).data.map((z) => z.district).join() === registry.join();
    const date = stillCurrent ? asOf : claim.issuedOn;
    const zoning = zoningFacts(built, parcelId, date);
    const statement = claimFacts(built, parcelId, ["zoning"]).facts.find((f) => f.id === `claim:${claim.id}`)!;
    const bySide = [...registry, claim.district].map((district) => consequences(built, district, uses, date));
    const documentSide = bySide.at(-1)!;
    const registrySides = bySide.slice(0, -1);
    const outcomes = new Set(bySide.map((side) => side.permissions.join()));
    const effect = uses.length === 0 ? "" : outcomes.size > 1
      ? `, which changes whether ${useList(uses)} is allowed` : `, with the same result for ${useList(uses)}`;
    return {
      conflicts: [{
        unresolved: true,
        topic: `Zoning of ${parcelName(built, parcelId)}${effect}`,
        positions: [
          {
            text: zoning.facts.map((f, i) => f.text + (registrySides[i]?.text ?? "")).join(" "),
            citationIds: [...zoning.facts, ...registrySides.flatMap((side) => side.facts)].map((f) => f.id),
          },
          { text: statement.text + documentSide.text, citationIds: [statement, ...documentSide.facts].map((f) => f.id) },
        ],
      }],
      facts: [...zoning.facts, statement, ...bySide.flatMap((side) => side.facts)],
      gaps: [...zoning.gaps, ...bySide.flatMap((side) => side.gaps)],
    };
  });
  const all = combineConflicts(sets);
  return { ...all, gaps: [...new Set([...gaps, ...all.gaps])] };
}

const coversAffiliates = /\b(affiliat\w*|related|subsidiar\w*|parents?|sister|group)\b/i;

/** Only relations the statement speaks about and the records confirm. Name-only matches prove nothing. */
function contradicts(finding: LienFinding, statement: string): boolean {
  return finding.active && finding.relations.some((r) =>
    r.type === "secured_by_parcel" || r.type === "owner" || (r.type === "affiliate" && coversAffiliates.test(statement)));
}

/**
 * An owner's statement that there are no liens, against the lien registry on the day of the document.
 * Statements made after `asOf` are left out.
 */
export function lienStatementConflicts(built: BuiltGraph, parcelId: string, asOf: string): ConflictSet {
  const { data: claims, gaps } = claimsAbout(built, parcelId);
  const sets = claims.filter((c) => c.kind === "owner_statement" && c.issuedOn <= asOf && deniesLiens.test(c.quote)).map((claim): ConflictSet => {
    const onStatementDate = liensForParcel(built, parcelId, claim.issuedOn);
    const contradicting = onStatementDate.data.filter((f) => contradicts(f, claim.quote));
    if (contradicting.length === 0) return { conflicts: [], facts: [], gaps: onStatementDate.gaps };

    const now = liensForParcel(built, parcelId, asOf).data;
    const lienFactsFound = contradicting.map((finding) => {
      // A lien still active today is described as of today, so the pack does not list it twice.
      const current = now.find((f) => f.lienId === finding.lienId && contradicts(f, claim.quote));
      return current ? lienFact(built, current, parcelId, asOf) : lienFact(built, finding, parcelId, claim.issuedOn);
    });
    const stated = claimFacts(built, parcelId, ["owner_statement"]).facts.find((f) => f.id === `claim:${claim.id}`)!;
    return {
      conflicts: [{
        unresolved: false,
        topic: `Owner's statement about liens, ${parcelName(built, parcelId)}`,
        positions: [
          { text: stated.text, citationIds: [stated.id] },
          {
            text: `The lien registry contradicts this. ${lienFactsFound.map((f) => f.text).join(" ")}`,
            citationIds: lienFactsFound.map((f) => f.id),
          },
        ],
      }],
      facts: [stated, ...lienFactsFound], gaps: onStatementDate.gaps,
    };
  });
  const all = combineConflicts(sets);
  return { ...all, gaps: [...new Set([...gaps, ...all.gaps])] };
}
