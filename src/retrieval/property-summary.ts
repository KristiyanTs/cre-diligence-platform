import { gapsIn, nodeId, type BuiltGraph } from "../core/graph.ts";
import {
  claimsAbout, controlOf, documentsAbout, isOnRecord, liensForParcel, ownersOn, permissionIn, recordOf, subgraph, zoningOn, zoningTimeline,
  type LienFinding, type PermissionResult, type StatedClaim,
} from "../core/queries.ts";
import { uses as allUses, type Use } from "../core/registry.ts";
import { squash } from "../core/text.ts";
import { documentKind } from "../ingest/document-kind.ts";
import type { DebtFinding, Fact, OwnerFinding, PropertySummary, StatedFinding, UseFinding } from "../server/contract.ts";
import { lienStatementConflicts, zoningConflicts } from "./conflicts.ts";
import { claimFacts, combine, controlFacts, lienFacts, ownerFacts, permissionFacts, zoningFacts } from "./facts.ts";
import type { SearchIndex } from "./search.ts";

// Everything the page shows about a property before any question. It only collects what the graph
// already answers. The words the reader sees are chosen in components/property-wording.ts.

/** One answer from every district in force. They can only differ if the registry has overlapping records. */
function permissionUnder(built: BuiltGraph, districts: string[], use: Use, date: string): PermissionResult {
  const results = new Set(districts.map((district) => permissionIn(built, district, use, date).data));
  return results.size === 0 ? "no_rule" : results.size > 1 ? "contradictory" : [...results][0]!;
}

const incompleteUses = (built: BuiltGraph) => gapsIn(built, ["zoning_assignments", "permitted_uses", "documents"]).length > 0;

function useFinding(built: BuiltGraph, parcelId: string, use: Use, today: string, claims: StatedClaim[]): UseFinding {
  const districts = zoningOn(built, parcelId, today).data.map((z) => z.district);
  const bans = claims.filter((claim) => claim.kind === "covenant" && claim.prohibitedUses.includes(use));
  // "No use other than light industry" names no banned use, and an uninterpreted restriction may ban any.
  const isRestricted = claims.some((claim) => (claim.kind === "covenant" && claim.prohibitedUses.length === 0) || (claim.kind === "unread" && (claim.topic === "restriction" || claim.topic === "zoning")));
  const conflicts = zoningConflicts(built, parcelId, [use], today);
  const disputes = claims.flatMap((claim): UseFinding["disputes"] => {
    if (claim.kind !== "zoning" || !conflicts.facts.some((f) => f.id === `claim:${claim.id}`)) return [];
    // A document that disagreed with an earlier zoning says nothing about today's.
    if (zoningOn(built, parcelId, claim.issuedOn).data.map((z) => z.district).join() !== districts.join()) return [];
    const document = documentsAbout(built, parcelId).data.find((d) => d.docId === claim.docId);
    return [{
      docId: claim.docId, documentTitle: claim.documentTitle, issuer: document?.issuer ?? "", issuedOn: claim.issuedOn, district: isOnRecord(built, "district", claim.district) ? recordOf(built, "district", claim.district).label : claim.district,
      permission: permissionUnder(built, [claim.district], use, today),
    }];
  });
  return {
    use, disputes, banned: bans.length > 0, unsure: isRestricted ? "restriction" : incompleteUses(built) ? "records" : null, permission: permissionUnder(built, districts, use, today),
    periods: zoningTimeline(built, parcelId, use).data.filter((p) => p.from <= today).map(({ from, to, district, permission }) => ({ from, to, district, permission })),
    facts: combine([
      permissionFacts(built, parcelId, use, today), zoningFacts(built, parcelId, today), conflicts,
      { facts: claimFacts(built, parcelId, ["covenant"]).facts.filter((f) => bans.some((claim) => f.id === `claim:${claim.id}`)), gaps: [] },
    ]).facts,
  };
}

function debtRelation(finding: LienFinding, parcelId: string): DebtFinding["on"] {
  const has = (type: LienFinding["relations"][number]["type"]) => finding.relations.some((r) => r.type === type);
  if (finding.securedParcelIds.includes(parcelId)) return "property";
  if (has("owner")) return finding.securedParcelIds.length === 0 ? "property" : "group";
  if (has("former_owner")) return "former_owner";
  return has("affiliate") ? "group" : "possible";
}

function debts(built: BuiltGraph, parcelId: string, today: string): DebtFinding[] {
  const { facts } = lienFacts(built, parcelId, today);
  const order: DebtFinding["on"][] = ["property", "former_owner", "possible", "group"];
  return liensForParcel(built, parcelId, today).data.map((finding): DebtFinding => ({
    lienId: finding.lienId, on: debtRelation(finding, parcelId), lienType: finding.lienType, holder: finding.holder, debtorName: finding.nameAsRecorded,
    amountUsd: finding.amountUsd, recordedDate: finding.recordedDate, releasedDate: finding.releasedDate, active: finding.active,
    securedBy: finding.securedParcelIds.map((id) => ({ parcelId: id, address: recordOf(built, "parcel", id).address })),
    fact: facts.find((f) => f.id === `lien:${finding.lienId}:${parcelId}:${today}`)!,
  })).sort((a, b) => Number(b.active) - Number(a.active) || order.indexOf(a.on) - order.indexOf(b.on) || b.amountUsd - a.amountUsd);
}

function owners(built: BuiltGraph, parcelId: string, today: string): OwnerFinding[] {
  const nameOf = (companyId: string) => recordOf(built, "company", companyId).label;
  return ownersOn(built, parcelId, today).data.map(({ companyId, name, nameAsRecorded, since }) => {
    const { status, topCompanyId, path, directOwners } = controlOf(built, companyId, today).data;
    const holdings = [...new Map([...path, ...directOwners].map((h) => [`${h.parentId} ${h.childId}`, h])).values()];
    return {
      companyId, name, nameAsRecorded, since, companyStatus: recordOf(built, "company", companyId).status,
      control: {
        status, top: topCompanyId ? { companyId: topCompanyId, name: nameOf(topCompanyId) } : null,
        holdings: holdings.map((h) => ({ parent: nameOf(h.parentId), child: nameOf(h.childId), percent: h.percent })),
      },
      facts: [
        ...ownerFacts(built, parcelId, today).facts.filter((f) => f.id.includes(`:${companyId}:`)),
        ...controlFacts(built, companyId, today).facts,
      ],
    };
  });
}

export function propertySummary(built: BuiltGraph, parcelId: string, today: string, index: Pick<SearchIndex, "passagesOf">): PropertySummary {
  const { label, address, existingUse } = recordOf(built, "parcel", parcelId);
  const claims = claimsAbout(built, parcelId).data;
  const stated = claimFacts(built, parcelId, ["zoning", "covenant", "owner_statement", "finding", "mitigation"]).facts;
  const toFinding = (claim: StatedClaim): StatedFinding => ({
    quote: squash(claim.quote), docId: claim.docId, documentTitle: claim.documentTitle, issuedOn: claim.issuedOn, page: claim.page,
    fact: stated.find((f) => f.id === `claim:${claim.id}`)!,
  });
  const findingsOf = (kind: StatedClaim["kind"]) => claims.filter((claim) => claim.kind === kind).map(toFinding);

  const statementConflicts = lienStatementConflicts(built, parcelId, today);
  const reports = documentsAbout(built, parcelId).data.map((d) => ({ ...d, kind: documentKind(d) }));
  const incomplete = (...files: Parameters<typeof gapsIn>[1]) => gapsIn(built, files).length > 0;
  const uses = allUses.map((use) => useFinding(built, parcelId, use, today, claims));
  const found = {
    uses, debts: debts(built, parcelId, today), owners: owners(built, parcelId, today),
    untrueStatements: statementConflicts.conflicts.flatMap(({ positions }) => {
      const claim = claims.find((c) => positions[0]!.citationIds.includes(`claim:${c.id}`));
      return claim ? [{ ...toFinding(claim), contradictedBy: statementConflicts.facts.filter((f) => positions[1]!.citationIds.includes(f.id)) }] : [];
    }),
    work: claims.flatMap((claim) => (claim.kind === "mitigation" ? [{ ...toFinding(claim), status: claim.status }] : [])),
    findings: findingsOf("finding"), covenants: findingsOf("covenant"),
    unread: claims.flatMap((claim) => (claim.kind === "unread" ? [{ ...toFinding(claim), topic: claim.topic }] : [])),
  };
  const facts: Fact[] = [
    ...found.uses.flatMap((f) => f.facts), ...found.debts.map((f) => f.fact), ...found.owners.flatMap((f) => f.facts),
    ...found.untrueStatements.flatMap((f) => [f.fact, ...f.contradictedBy]),
    ...[...found.work, ...found.findings, ...found.covenants, ...found.unread].map((f) => f.fact),
  ];
  return {
    parcel: { id: parcelId, label, address, existingUse },
    zoning: zoningOn(built, parcelId, today).data.map(({ district, since }) => ({ district: recordOf(built, "district", district).label, since })),
    ...found,
    conditionNotes: reports.filter((d) => d.kind === "inspection").flatMap((d) => index.passagesOf(d.docId, Infinity))
      .filter((p) => /\bcondition\b/i.test(p.heading) && !p.suspicious),
    missing: (["inspection", "zoning"] as const).filter((kind) => !reports.some((d) => d.kind === kind)),
    incomplete: {
      uses: incompleteUses(built), debts: incomplete("liens", "ownership", "company_relationships", "companies"),
      owners: incomplete("ownership", "company_relationships", "companies"), work: incomplete("documents"),
    },
    graph: subgraph(built, {
      nodes: [nodeId("parcel", parcelId), ...facts.flatMap((f) => f.evidence.nodes)], edges: [...new Set(facts.flatMap((f) => f.evidence.edges))],
    }),
  };
}
