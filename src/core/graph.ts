import { MultiDirectedGraph } from "graphology";
import { nameDifference } from "./company-names.ts";
import type { DocumentClaim, SourceDocument } from "./documents.ts";
import type { Issue, Permission, Registries, RegistryName, RegistrySource, Source, Use } from "./registry.ts";
import { shorten, squash } from "./text.ts";

interface Interval { validFrom: string; validTo: string | null }

/** Districts and uses have no source: cite the edge that connects them, which has one. */
export type NodeAttributes = { label: string; source: Source | null } & (
  | { type: "parcel"; address: string; lotAreaSqft: number; buildingAreaSqft: number; existingUse: string }
  | { type: "company"; status: string; officers: string[] }
  | { type: "name" }
  | { type: "district" }
  | { type: "use" }
  | {
      type: "lien"; lienType: string; holder: string; amountUsd: number;
      recordedDate: string; releasedDate: string | null; instrumentRef: string;
    }
  | { type: "document"; title: string; issuer: string; issuedOn: string; parcelId: string | null }
  | { type: "claim"; claim: DocumentClaim }
);

type Plain<T extends string> = T extends string ? { type: T } : never;

export type EdgeAttributes = { source: Source } & (
  | ({ type: "OWNED_BY"; nameAsRecorded: string; recordedDate: string; deedRef: string } & Interval)
  | ({ type: "PARENT_OF"; percent: number } & Interval)
  | ({ type: "ZONED_AS"; ordinanceRef: string } & Interval)
  | ({ type: "PERMITS"; permission: Permission; ordinanceRef: string } & Interval)
  | Plain<"DEBTOR" | "SECURED_BY" | "ALIAS_OF" | "POSSIBLE_SAME_AS">
  /** document -> claim, claim -> parcel, and claim -> district or use. */
  | Plain<"STATES" | "ABOUT" | "STATES_ZONING" | "PROHIBITS">
);

export type DiligenceGraph = MultiDirectedGraph<NodeAttributes, EdgeAttributes>;
export interface BuiltGraph { graph: DiligenceGraph; issues: Issue[] }

/** Every graph ID starts with its type, so a district and a company can share a code. */
export const nodeId = (type: NodeAttributes["type"], id: string) => `${type}:${id}`;
/** The ID without its type, as it appears in the registry. */
export const plainId = (graphId: string) => graphId.slice(graphId.indexOf(":") + 1);

/** A name as written in one record. Record IDs are only unique within a file. */
export const nameNodeId = (file: RegistryName, recordId: string) => nodeId("name", `${file}/${recordId}`);

/** Start date included, end date excluded. Dates are ISO strings, so they compare as text. */
export const isInForce = ({ validFrom, validTo }: Interval, date: string) =>
  validFrom <= date && (validTo === null || date < validTo);

const overlaps = (a: Interval, b: Interval) =>
  (b.validTo === null || a.validFrom < b.validTo) && (a.validTo === null || b.validFrom < a.validTo);

const interval = (row: { valid_from: string; valid_to: string | null }): Interval =>
  ({ validFrom: row.valid_from, validTo: row.valid_to });

export function buildGraph(registries: Registries): BuiltGraph {
  const graph: DiligenceGraph = new MultiDirectedGraph<NodeAttributes, EdgeAttributes>();
  const issues = [...registries.issues];
  const report = ({ file, row, recordId }: RegistrySource, message: string) =>
    issues.push({ file, row, recordId, message });

  /** Never invents a node: a record that refers to something unknown is reported and skipped. */
  function known(source: RegistrySource, type: NodeAttributes["type"], id: string): boolean {
    if (graph.hasNode(nodeId(type, id))) return true;
    report(source, `unknown ${type} ${id}`);
    return false;
  }

  function reportOverlap(from: string, type: "OWNED_BY" | "ZONED_AS" | "PERMITS", next: Interval, source: RegistrySource, to?: string) {
    graph.forEachOutEdge(from, (key, edge, _from, target) => {
      if (edge.type === type && (to === undefined || target === to) && overlaps(edge, next)) {
        report(source, `dates overlap with ${plainId(key)}`);
      }
    });
  }

  /** Legal name plus every spelling found on a deed, by company. */
  const knownNames = new Map(registries.companies.map((c) => [c.company_id, [c.legal_name]]));
  const closest = (name: string, companyId: string) => {
    const differences = knownNames.get(companyId)!.map((n) => nameDifference(name, n)).filter((d) => d !== null);
    return differences.length > 0 ? Math.min(...differences) : null;
  };

  /**
   * Links a recorded name to the company its record identifies. If another company fits the name
   * better, the ID may be wrong, so that company is added as a possible match and reported.
   */
  function addRecordedName(source: RegistrySource, name: string, companyId: string | null) {
    const legalName = companyId && graph.getNodeAttribute(nodeId("company", companyId), "label");
    if (name === legalName) return;
    const node = nameNodeId(source.file, source.recordId);
    graph.addNode(node, { type: "name", label: name, source });
    const own = companyId ? closest(name, companyId) : null;
    if (companyId) {
      graph.addDirectedEdgeWithKey(`alias:${source.file}/${source.recordId}`, node, nodeId("company", companyId), { type: "ALIAS_OF", source });
    }
    const candidates = [...knownNames.keys()].filter((id) => {
      const difference = id === companyId ? null : closest(name, id);
      return difference !== null && (own === null || difference < own);
    });
    for (const id of candidates) {
      graph.addDirectedEdgeWithKey(`possible:${source.file}/${source.recordId}:${id}`, node, nodeId("company", id), { type: "POSSIBLE_SAME_AS", source });
    }
    if (companyId && candidates.length > 0) {
      report(source, `has company ID ${companyId}, but the name "${name}" fits ${candidates.join(", ")} better`);
    } else if (companyId && own === null) {
      report(source, `recorded name "${name}" does not resemble ${companyId} "${legalName}"`);
    } else if (candidates.length === 0 && !companyId) {
      report(source, `"${name}" has no company ID and matches no known company`);
    }
  }

  for (const p of registries.parcels) {
    graph.addNode(nodeId("parcel", p.parcel_id), {
      type: "parcel", label: p.label, address: p.address, lotAreaSqft: p.lot_area_sqft,
      buildingAreaSqft: p.building_area_sqft, existingUse: p.existing_use, source: p.source,
    });
  }
  for (const c of registries.companies) {
    graph.addNode(nodeId("company", c.company_id), { type: "company", label: c.legal_name, status: c.status, officers: c.officers, source: c.source });
  }

  for (const rule of registries.permitted_uses) {
    const { source } = rule;
    const district = nodeId("district", rule.district_code);
    graph.mergeNode(district, { type: "district", label: `${rule.district_code} ${rule.district_name}`, source: null });
    for (const [use, permission] of Object.entries(rule.uses)) {
      const target = nodeId("use", use);
      graph.mergeNode(target, { type: "use", label: use.replaceAll("_", " "), source: null });
      reportOverlap(district, "PERMITS", interval(rule), source, target);
      graph.addDirectedEdgeWithKey(`permits:${rule.rule_id}:${use}`, district, target, {
        type: "PERMITS", permission, ordinanceRef: rule.ordinance_ref, ...interval(rule), source,
      });
    }
  }

  for (const o of registries.ownership) {
    const { source } = o;
    if (!known(source, "parcel", o.parcel_id) || !known(source, "company", o.owner_company_id)) continue;
    const parcel = nodeId("parcel", o.parcel_id);
    reportOverlap(parcel, "OWNED_BY", interval(o), source);
    graph.addDirectedEdgeWithKey(`owned:${o.record_id}`, parcel, nodeId("company", o.owner_company_id), {
      type: "OWNED_BY", nameAsRecorded: o.owner_name_as_recorded, recordedDate: o.recorded_date,
      deedRef: o.deed_ref, ...interval(o), source,
    });
    addRecordedName(source, o.owner_name_as_recorded, o.owner_company_id);
  }
  for (const o of registries.ownership) knownNames.get(o.owner_company_id)?.push(o.owner_name_as_recorded);

  const stakesIn = Map.groupBy(registries.company_relationships, (r) => r.child_company_id);
  for (const r of registries.company_relationships) {
    const { source } = r;
    if (!known(source, "company", r.parent_company_id) || !known(source, "company", r.child_company_id)) continue;
    // A total can only rise on the day a holding starts, so checking start dates is enough.
    const total = stakesIn.get(r.child_company_id)!.filter((other) => isInForce(interval(other), r.valid_from))
      .reduce((sum, other) => sum + other.ownership_percent, 0);
    if (total > 100) report(source, `recorded owners of ${r.child_company_id} add up to ${total}%`);
    graph.addDirectedEdgeWithKey(`holds:${r.record_id}`, nodeId("company", r.parent_company_id), nodeId("company", r.child_company_id), {
      type: "PARENT_OF", percent: r.ownership_percent, ...interval(r), source,
    });
  }

  for (const z of registries.zoning_assignments) {
    const { source } = z;
    if (!known(source, "parcel", z.parcel_id) || !known(source, "district", z.district_code)) continue;
    const parcel = nodeId("parcel", z.parcel_id);
    reportOverlap(parcel, "ZONED_AS", interval(z), source);
    graph.addDirectedEdgeWithKey(`zoned:${z.record_id}`, parcel, nodeId("district", z.district_code), {
      type: "ZONED_AS", ordinanceRef: z.ordinance_ref, ...interval(z), source,
    });
  }

  for (const l of registries.liens) {
    const { source } = l;
    const lien = nodeId("lien", l.lien_id);
    graph.addNode(lien, {
      type: "lien", label: `${l.lien_type} lien, ${l.holder}`, lienType: l.lien_type, holder: l.holder,
      amountUsd: l.amount_usd, recordedDate: l.recorded_date, releasedDate: l.released_date,
      instrumentRef: l.instrument_ref, source,
    });
    if (l.secured_parcel_id && known(source, "parcel", l.secured_parcel_id)) {
      graph.addDirectedEdgeWithKey(`secured:${l.lien_id}`, lien, nodeId("parcel", l.secured_parcel_id), { type: "SECURED_BY", source });
    }
    const companyId = l.debtor_company_id && known(source, "company", l.debtor_company_id) ? l.debtor_company_id : null;
    addRecordedName(source, l.debtor_name_as_recorded, companyId);
    // Without a usable company ID the debtor is only a name, linked to look-alikes for review.
    graph.addDirectedEdgeWithKey(`debtor:${l.lien_id}`, lien,
      companyId ? nodeId("company", companyId) : nameNodeId("liens", l.lien_id), { type: "DEBTOR", source });
  }

  return { graph, issues };
}

/**
 * Adds what documents say. Document zoning uses its own edge type, so it can contradict the
 * registry without overwriting it. A quote that is not on its page is rejected.
 */
export function addDocuments({ graph, issues }: BuiltGraph, documents: SourceDocument[], claims: DocumentClaim[]): void {
  const byId = new Map(documents.map((d) => [d.docId, d]));
  for (const d of documents) {
    const first = d.pages[0];
    graph.addNode(nodeId("document", d.docId), {
      type: "document", label: `${d.title}, ${d.issuedOn}`, title: d.title, issuer: d.issuer, issuedOn: d.issuedOn, parcelId: d.parcelId,
      source: first ? { kind: "document", docId: d.docId, page: first.page, quote: d.title } : null,
    });
    if (d.parcelId && !graph.hasNode(nodeId("parcel", d.parcelId))) {
      issues.push({ file: "documents", row: 0, recordId: d.docId, message: `${d.docId}: covers parcel "${d.parcelId}", which is not in the parcel registry, so it is used for no parcel` });
    }
  }
  for (const claim of claims) {
    const reject = (message: string) =>
      issues.push({ file: "documents", row: claim.page, recordId: claim.id, message: `${claim.docId}: ${message}` });
    const page = byId.get(claim.docId)?.pages.find((p) => p.page === claim.page);
    if (!page || !claim.quote.trim() || !squash(page.text).includes(squash(claim.quote))) {
      reject("quote not found on the cited page");
      continue;
    }
    if (!graph.hasNode(nodeId("parcel", claim.parcelId))) {
      reject(`unknown parcel ${claim.parcelId}`);
      continue;
    }
    if (graph.hasNode(nodeId("claim", claim.id))) {
      reject("duplicate claim ID");
      continue;
    }
    const source: Source = { kind: "document", docId: claim.docId, page: claim.page, quote: claim.quote };
    const node = nodeId("claim", claim.id);
    graph.addNode(node, { type: "claim", label: `${claim.kind.replaceAll("_", " ")}: "${shorten(claim.quote)}"`, claim, source });
    graph.addDirectedEdgeWithKey(`states:${claim.id}`, nodeId("document", claim.docId), node, { type: "STATES", source });
    graph.addDirectedEdgeWithKey(`about:${claim.id}`, node, nodeId("parcel", claim.parcelId), { type: "ABOUT", source });
    if (claim.kind === "zoning") {
      const district = nodeId("district", claim.district);
      if (graph.hasNode(district)) graph.addDirectedEdgeWithKey(`states-zoning:${claim.id}`, node, district, { type: "STATES_ZONING", source });
      else reject(`states unknown district ${claim.district}`);
    }
    if (claim.kind === "covenant") {
      for (const use of new Set<Use>(claim.prohibitedUses)) {
        graph.addDirectedEdgeWithKey(`prohibits:${claim.id}:${use}`, node, nodeId("use", use), { type: "PROHIBITS", source });
      }
    }
  }
}

/** Loading problems that could make an answer drawn from these files incomplete. */
export const gapsIn = (built: BuiltGraph, files: (RegistryName | "documents")[]) =>
  built.issues.filter((issue) => files.includes(issue.file));
