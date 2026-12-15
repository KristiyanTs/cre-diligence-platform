import type { DocumentClaim } from "./documents.ts";
import { gapsIn, isInForce, nameNodeId, nodeId, plainId, type BuiltGraph, type DiligenceGraph, type EdgeAttributes, type NodeAttributes } from "./graph.ts";
import { isIsoDate, type Issue, type Permission, type RegistryName, type Source, type Use } from "./registry.ts";

// Deterministic answers from the graph, and the only code outside graph.ts that walks it.
// Arguments and results use plain registry IDs. Evidence uses graph IDs.
// Every dated function takes an explicit date, because "today" and "historically" differ.

/** A company controls another when it and the companies it controls own more than half of it. */
const CONTROL_PERCENT = 50;

/** Graph IDs an answer rests on. The UI draws them and citations open them. */
export interface Evidence { nodes: string[]; edges: string[] }
export interface Answer<T> {
  data: T;
  evidence: Evidence;
  /** Records that could not be loaded and might have changed this answer. */
  gaps: Issue[];
}

/** The question itself is invalid, e.g. an unknown parcel. Never answered with an empty result. */
export class QueryInputError extends Error {}

type EdgeType = EdgeAttributes["type"];
type EdgeOf<T extends EdgeType> = { key: string; from: string; to: string } & Extract<EdgeAttributes, { type: T }>;

function edges<T extends EdgeType>(graph: DiligenceGraph, node: string, direction: "in" | "out", type: T): EdgeOf<T>[] {
  const found: EdgeOf<T>[] = [];
  const visit = (key: string, edge: EdgeAttributes, from: string, to: string) => {
    if (edge.type === type) found.push({ ...edge, key, from, to } as EdgeOf<T>);
  };
  if (direction === "out") graph.forEachOutEdge(node, visit);
  else graph.forEachInEdge(node, visit);
  return found.sort((a, b) => a.key.localeCompare(b.key));
}

function requireNode(graph: DiligenceGraph, type: NodeAttributes["type"], id: string): string {
  const node = nodeId(type, id);
  if (!graph.hasNode(node)) throw new QueryInputError(`Unknown ${type}: ${id}`);
  return node;
}

function requireDate(date: string): void {
  if (!isIsoDate(date)) throw new QueryInputError(`Not a valid date (YYYY-MM-DD): ${date}`);
}

function answer<T>(built: BuiltGraph, data: T, edgeKeys: Iterable<string>, files: (RegistryName | "documents")[], nodes: string[] = []): Answer<T> {
  const uniqueEdges = [...new Set(edgeKeys)];
  const ends = uniqueEdges.flatMap((key) => built.graph.extremities(key));
  return { data, evidence: { nodes: [...new Set([...nodes, ...ends])], edges: uniqueEdges }, gaps: gapsIn(built, files) };
}

/** The edges and everything they connect, plus any extra nodes. */
export const evidenceOf = ({ graph }: BuiltGraph, edgeKeys: string[], nodes: string[] = []): Evidence =>
  ({ nodes: [...new Set([...nodes, ...edgeKeys.flatMap((key) => graph.extremities(key))])], edges: edgeKeys });

/** The records behind the evidence. Edges name them exactly, so nodes count only when there are no edges. */
export function sourcesOf({ graph }: BuiltGraph, evidence: Evidence): Source[] {
  const fromEdges = evidence.edges.map((key) => graph.getEdgeAttribute(key, "source"));
  const fromNodes = evidence.nodes.map((id) => graph.getNodeAttribute(id, "source")).filter((s) => s !== null);
  const sources = fromEdges.length > 0 ? fromEdges : fromNodes;
  return [...new Map(sources.map((s) => [JSON.stringify(s), s])).values()];
}

const MAX_REMEMBERED = 40;

/**
 * Keeps what a whole-graph scan found, so checking thousands of properties does not repeat it for each one.
 * The graph only ever grows while it is loaded, so a changed size means the result is out of date.
 */
function remembered<T>(compute: (built: BuiltGraph, key: string) => T): (built: BuiltGraph, key?: string) => T {
  const byGraph = new WeakMap<DiligenceGraph, { size: string; results: Map<string, T> }>();
  return (built, key = "") => {
    const size = `${built.graph.order} ${built.graph.size}`;
    let entry = byGraph.get(built.graph);
    if (entry?.size !== size) byGraph.set(built.graph, entry = { size, results: new Map() });
    // Many different dates would fill the memory.
    if (entry.results.size >= MAX_REMEMBERED && !entry.results.has(key)) entry.results.clear();
    if (!entry.results.has(key)) entry.results.set(key, compute(built, key));
    return entry.results.get(key)!;
  };
}

function groupBy<T>(items: Iterable<T>, keysOf: (item: T) => Iterable<string>): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    for (const key of new Set(keysOf(item))) {
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
  }
  return groups;
}

// What is on record

type NodeOf<T extends NodeAttributes["type"]> = Extract<NodeAttributes, { type: T }>;

const nodesByType = remembered(({ graph }, type) => graph.filterNodes((_id, node) => node.type === type).sort()
  .map((node) => ({ ...graph.getNodeAttributes(node), id: plainId(node) })));
/** A new list every time, so a caller may sort it. */
const nodesOf = <T extends NodeAttributes["type"]>(built: BuiltGraph, type: T) => [...nodesByType(built, type)] as ({ id: string } & NodeOf<T>)[];

export const parcelsOnRecord = (built: BuiltGraph) => nodesOf(built, "parcel");
export const companiesOnRecord = (built: BuiltGraph) => nodesOf(built, "company");
export const districtsOnRecord = (built: BuiltGraph) => nodesOf(built, "district");
export const liensOnRecord = (built: BuiltGraph) => nodesOf(built, "lien");

/** The record itself. Throws for an unknown ID. */
export function recordOf<T extends "parcel" | "company" | "district">({ graph }: BuiltGraph, type: T, id: string): NodeOf<T> {
  return graph.getNodeAttributes(requireNode(graph, type, id)) as NodeOf<T>;
}

export const isOnRecord = ({ graph }: BuiltGraph, type: NodeAttributes["type"], id: string) => graph.hasNode(nodeId(type, id));

/** Spellings found on records that identify the company by ID. */
export const recordedNames = remembered(({ graph }) => {
  const names: { companyId: string; name: string }[] = [];
  graph.forEachEdge((_key, edge, from, to) => {
    if (edge.type === "ALIAS_OF") names.push({ companyId: plainId(to), name: graph.getNodeAttribute(from, "label") });
  });
  return names;
});

// Ownership and control

export interface Owner { companyId: string; name: string; nameAsRecorded: string; since: string; until: string | null }

function ownerOf(graph: DiligenceGraph, edge: EdgeOf<"OWNED_BY">): Owner {
  return {
    companyId: plainId(edge.to), name: graph.getNodeAttribute(edge.to, "label"),
    nameAsRecorded: edge.nameAsRecorded, since: edge.validFrom, until: edge.validTo,
  };
}

/** Usually one owner. Returns all of them if the registry has overlapping records. */
export function ownersOn(built: BuiltGraph, parcelId: string, date: string): Answer<Owner[]> {
  requireDate(date);
  const parcel = requireNode(built.graph, "parcel", parcelId);
  const current = edges(built.graph, parcel, "out", "OWNED_BY").filter((e) => isInForce(e, date));
  return answer(built, current.map((e) => ownerOf(built.graph, e)), current.map((e) => e.key), ["ownership", "companies"], [parcel]);
}

/** Parcels owned by any of the companies on any of the dates. */
export const parcelsOwnedBy = (built: BuiltGraph, companyIds: string[], dates: string[]): string[] =>
  [...new Set(companyIds.map((id) => nodeId("company", id)).filter((company) => built.graph.hasNode(company))
    .flatMap((company) => edges(built.graph, company, "in", "OWNED_BY")).filter((e) => dates.some((date) => isInForce(e, date))).map((e) => e.from))].sort().map(plainId);

/** Every period in which the company owned the parcel. */
export function ownershipPeriods({ graph }: BuiltGraph, parcelId: string, companyId: string): { from: string; to: string | null }[] {
  return edges(graph, requireNode(graph, "parcel", parcelId), "out", "OWNED_BY")
    .filter((e) => e.to === nodeId("company", companyId)).map((e) => ({ from: e.validFrom, to: e.validTo }));
}

/** Start dates of the parcel's ownership or zoning records that are in force on none of the `covered` dates. */
export function otherStartDates({ graph }: BuiltGraph, parcelId: string, type: "OWNED_BY" | "ZONED_AS", covered: string[]): string[] {
  const records = edges<"OWNED_BY" | "ZONED_AS">(graph, requireNode(graph, "parcel", parcelId), "out", type);
  return [...new Set(records.filter((e) => !covered.some((date) => isInForce(e, date))).map((e) => e.validFrom))].sort();
}

/** One company's direct stake in another. Several records for the same pair are added up. */
export interface Holding { parentId: string; childId: string; percent: number }
type HoldingWithKeys = Holding & { keys: string[] };

/** Every holding on the date, by company: those of all the companies it is linked to by any chain of stakes. */
const linkedHoldings = remembered(({ graph }, date) => {
  const byPair = new Map<string, HoldingWithKeys>();
  graph.forEachEdge((key, edge, parent, child) => {
    if (edge.type !== "PARENT_OF" || !isInForce(edge, date)) return;
    const pair = `${parent} ${child}`;
    const holding = byPair.get(pair) ?? { parentId: plainId(parent), childId: plainId(child), percent: 0, keys: [] };
    byPair.set(pair, { ...holding, percent: holding.percent + edge.percent, keys: [...holding.keys, key] });
  });
  // Companies in different chains say nothing about each other, so each chain is kept apart.
  const all = [...byPair.values()];
  const touching = groupBy(all, (h) => [h.parentId, h.childId]);
  const byCompany = new Map<string, HoldingWithKeys[]>();
  for (const start of touching.keys()) {
    if (byCompany.has(start)) continue;
    const linked = new Set([start]);
    for (const id of linked) for (const h of touching.get(id)!) linked.add(h.parentId).add(h.childId);
    const holdings = all.filter((h) => linked.has(h.parentId));
    for (const id of linked) byCompany.set(id, holdings);
  }
  return byCompany;
});
const holdingsAround = (built: BuiltGraph, companyId: string, date: string) => linkedHoldings(built, date).get(companyId) ?? [];

/** Companies joined to this one by any chain of stakes, itself included. All others have no link to it. */
export const linkedCompanies = (built: BuiltGraph, companyId: string, date: string): Set<string> =>
  new Set([companyId, ...holdingsAround(built, companyId, date).flatMap((h) => [h.parentId, h.childId])]);

/** Companies that `companyId` controls, directly or through others it controls. */
function controlledBy(holdings: Holding[], companyId: string): Set<string> {
  const group = new Set([companyId]);
  for (let before = 0; before !== group.size; ) {
    before = group.size;
    const stakes = new Map<string, number>();
    for (const h of holdings) {
      if (group.has(h.parentId)) stakes.set(h.childId, (stakes.get(h.childId) ?? 0) + h.percent);
    }
    for (const [childId, percent] of stakes) if (percent > CONTROL_PERCENT) group.add(childId);
  }
  group.delete(companyId);
  return group;
}

/** Shortest chain of holdings, followed in either direction, from one company to every company it reaches. */
function pathsFrom(start: string, holdings: HoldingWithKeys[]): Map<string, HoldingWithKeys[]> {
  const paths = new Map<string, HoldingWithKeys[]>([[start, []]]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const h of holdings) {
      const other = h.parentId === current ? h.childId : h.childId === current ? h.parentId : null;
      if (other === null || paths.has(other)) continue;
      paths.set(other, [...paths.get(current)!, h]);
      queue.push(other);
    }
  }
  return paths;
}

interface ControlGroup {
  /** Every company that controls this one. */
  controllers: string[];
  /** Holdings that establish control within the group. */
  links: HoldingWithKeys[];
  /** Path from the company to each member of the group, itself included. */
  paths: Map<string, HoldingWithKeys[]>;
}

function controlGroup(companyId: string, holdings: HoldingWithKeys[]): ControlGroup {
  const controllers = [...new Set(holdings.map((h) => h.parentId))]
    .filter((id) => id !== companyId && controlledBy(holdings, id).has(companyId)).sort();
  const links = new Set<HoldingWithKeys>();
  for (const head of [...controllers, companyId]) {
    const controlled = controlledBy(holdings, head);
    for (const h of holdings) {
      if ((h.parentId === head || controlled.has(h.parentId)) && controlled.has(h.childId)) links.add(h);
    }
  }
  return { controllers, links: [...links], paths: pathsFrom(companyId, [...links]) };
}

/** All records that establish the path, including stakes that only count when added together. */
const pathKeys = (path: HoldingWithKeys[], links: HoldingWithKeys[]) =>
  links.filter((h) => path.some((step) => step.childId === h.childId)).flatMap((h) => h.keys);

const toHoldings = (path: HoldingWithKeys[]): Holding[] =>
  path.map(({ parentId, childId, percent }) => ({ parentId, childId, percent }));

export interface ControlReport {
  /**
   * "independent": no controlling owner on record. "circular": the recorded owners control each other.
   * "contradictory": more than one unrelated controller, which the records cannot both support.
   */
  status: "controlled" | "independent" | "circular" | "contradictory";
  topCompanyId: string | null;
  path: Holding[];
  directOwners: Holding[];
  unrecordedPercent: number;
}

export function controlOf(built: BuiltGraph, companyId: string, date: string): Answer<ControlReport> {
  requireDate(date);
  const company = requireNode(built.graph, "company", companyId);
  const holdings = holdingsAround(built, companyId, date);
  const { controllers, links, paths } = controlGroup(companyId, holdings);
  const tops = controllers.filter((id) => !controllers.some((other) => other !== id && controlledBy(holdings, other).has(id))
    && !controlledBy(holdings, companyId).has(id));
  const status = controllers.length === 0 ? "independent" : tops.length === 1 ? "controlled"
    : tops.length === 0 ? "circular" : "contradictory";
  const topCompanyId = status === "controlled" ? tops[0]! : null;
  const loop = links.filter((h) => [companyId, ...controllers].includes(h.parentId) && [companyId, ...controllers].includes(h.childId));
  const path = topCompanyId ? paths.get(topCompanyId)! : loop;
  const directOwners = holdings.filter((h) => h.childId === companyId);
  return answer(built, {
    status, topCompanyId, path: toHoldings(path), directOwners: toHoldings(directOwners),
    unrecordedPercent: Math.max(0, 100 - directOwners.reduce((sum, h) => sum + h.percent, 0)),
  }, [...pathKeys(path, links), ...directOwners.flatMap((h) => h.keys)], ["company_relationships", "companies"], [company]);
}

export interface StakeBelow {
  companyId: string;
  controlled: boolean;
  /** From the company asked about down to this one. */
  path: Holding[];
  edges: string[];
}

/** Companies below this one: those it controls, and those where it and they hold only a minority stake. */
export function companiesBelow(built: BuiltGraph, companyId: string, date: string): Answer<StakeBelow[]> {
  requireDate(date);
  const company = requireNode(built.graph, "company", companyId);
  const holdings = holdingsAround(built, companyId, date);
  const controlled = controlledBy(holdings, companyId);
  const group = new Set([companyId, ...controlled]);
  const held = holdings.filter((h) => group.has(h.parentId) && h.childId !== companyId);
  const paths = pathsFrom(companyId, held);
  const below = [...new Set(held.map((h) => h.childId))].sort();
  return answer(built, below.map((id) => ({ companyId: id, controlled: controlled.has(id), path: toHoldings(paths.get(id)!), edges: pathKeys(paths.get(id)!, held) })),
    held.flatMap((h) => h.keys), ["company_relationships", "companies"], [company]);
}

/** Days on which a recorded stake in the company's group began or ended, oldest first. */
export function controlChangeDates({ graph }: BuiltGraph, companyId: string): string[] {
  const stakes: { key: string; parent: string; child: string; dates: (string | null)[] }[] = [];
  graph.forEachEdge((key, edge, parent, child) => {
    if (edge.type === "PARENT_OF") stakes.push({ key, parent, child, dates: [edge.validFrom, edge.validTo] });
  });
  const above = new Set([nodeId("company", companyId)]);
  for (let before = 0; before !== above.size; ) {
    before = above.size;
    for (const s of stakes) if (above.has(s.child)) above.add(s.parent);
  }
  return [...new Set(stakes.filter((s) => above.has(s.child)).flatMap((s) => s.dates).filter((d) => d !== null))].sort();
}

const companiesByOfficer = remembered((built) => groupBy(companiesOnRecord(built), (c) => c.officers));

/** Other companies that list the same officer. A lead to follow, never evidence of control. */
export function sharedOfficers(built: BuiltGraph, companyId: string): { officer: string; companyIds: string[] }[] {
  const byOfficer = companiesByOfficer(built);
  return recordOf(built, "company", companyId).officers
    .map((officer) => ({ officer, companyIds: byOfficer.get(officer)!.map((c) => c.id).filter((id) => id !== companyId) }))
    .filter((shared) => shared.companyIds.length > 0);
}

export interface CompanyLink {
  /** Path through controlling stakes, or null when the records do not show common control. */
  controlPath: Holding[] | null;
  /** Path through any recorded stake, however small. A link, not control. */
  anyPath: Holding[] | null;
}

export function companyLink(built: BuiltGraph, a: string, b: string, date: string): Answer<CompanyLink> {
  requireDate(date);
  const nodes = [requireNode(built.graph, "company", a), requireNode(built.graph, "company", b)];
  const holdings = holdingsAround(built, a, date);
  const { links, paths } = controlGroup(a, holdings);
  const control = paths.get(b);
  const any = pathsFrom(a, holdings).get(b);
  const keys = control ? pathKeys(control, links) : (any ?? []).flatMap((h) => h.keys);
  return answer(built, {
    controlPath: control ? toHoldings(control) : null, anyPath: any ? toHoldings(any) : null,
  }, keys, ["company_relationships", "companies"], nodes);
}

// Zoning

/** "no_rule": nothing on file covers the period. "contradictory": the rules on file disagree. */
export type PermissionResult = Permission | "no_rule" | "contradictory";

function rulesFor(graph: DiligenceGraph, district: string, use: Use): EdgeOf<"PERMITS">[] {
  return edges(graph, district, "out", "PERMITS").filter((e) => e.to === nodeId("use", use));
}

function resolve(rules: EdgeOf<"PERMITS">[]): PermissionResult {
  const permissions = new Set(rules.map((r) => r.permission));
  return permissions.size === 0 ? "no_rule" : permissions.size > 1 ? "contradictory" : [...permissions][0]!;
}

/** What a district allows, whichever parcel it applies to. */
export function permissionIn(built: BuiltGraph, district: string, use: Use, date: string): Answer<PermissionResult> {
  requireDate(date);
  const node = requireNode(built.graph, "district", district);
  const rules = rulesFor(built.graph, node, use).filter((r) => isInForce(r, date));
  return answer(built, resolve(rules), rules.map((r) => r.key), ["permitted_uses"], [node]);
}

export function zoningOn(built: BuiltGraph, parcelId: string, date: string): Answer<{ district: string; since: string; ordinanceRef: string }[]> {
  requireDate(date);
  const parcel = requireNode(built.graph, "parcel", parcelId);
  const current = edges(built.graph, parcel, "out", "ZONED_AS").filter((e) => isInForce(e, date));
  return answer(built, current.map((e) => ({ district: plainId(e.to), since: e.validFrom, ordinanceRef: e.ordinanceRef })),
    current.map((e) => e.key), ["zoning_assignments", "permitted_uses"], [parcel]);
}

export interface ZoningPeriod { from: string; to: string | null; district: string; permission: PermissionResult; edges: string[] }

/** Each period in which both the zoning and the rule for this use stayed the same, oldest first. */
export function zoningTimeline(built: BuiltGraph, parcelId: string, use: Use): Answer<ZoningPeriod[]> {
  const parcel = requireNode(built.graph, "parcel", parcelId);
  const periods: ZoningPeriod[] = [];
  for (const zone of edges(built.graph, parcel, "out", "ZONED_AS")) {
    const rules = rulesFor(built.graph, zone.to, use);
    const ruleChanges = rules.flatMap((r) => [r.validFrom, r.validTo])
      .filter((d): d is string => d !== null && d > zone.validFrom && isInForce(zone, d));
    const starts = [...new Set([zone.validFrom, ...ruleChanges])].sort();
    starts.forEach((from, i) => {
      const inForce = rules.filter((r) => isInForce(r, from));
      periods.push({
        from, to: starts[i + 1] ?? zone.validTo, district: plainId(zone.to),
        permission: resolve(inForce), edges: [zone.key, ...inForce.map((r) => r.key)],
      });
    });
  }
  periods.sort((a, b) => a.from.localeCompare(b.from));
  return answer(built, periods, periods.flatMap((p) => p.edges), ["zoning_assignments", "permitted_uses"], [parcel]);
}

// Liens

export type LienRelation =
  | { type: "secured_by_parcel" }
  | { type: "owner"; companyId: string }
  /** Recorded against a past owner while it held the parcel, so it may still attach to it. */
  | { type: "former_owner"; companyId: string; ownedUntil: string }
  /** Exposure through common control. Not a claim on this parcel. */
  | { type: "affiliate"; companyId: string; path: Holding[] }
  /** Only the name points to the owner, an affiliate, or a company that owned the parcel at the time. Needs human review. */
  | { type: "possible_match"; nameAsRecorded: string; candidateCompanyIds: string[]; formerOwners: { companyId: string; ownedUntil: string }[] };

/** A lien as recorded, before asking how it relates to any parcel. */
export interface LienRecord {
  lienId: string;
  lienType: string;
  holder: string;
  amountUsd: number;
  recordedDate: string;
  releasedDate: string | null;
  active: boolean;
  securedParcelIds: string[];
  /** Null when the record names the debtor without a usable company ID. */
  debtorId: string | null;
  debtorName: string;
  /** Companies the recorded name resembles, when it may mean another company than the ID says. */
  candidateIds: string[];
  nameAsRecorded: string;
  /** Edges to the debtor and the security, and edges from the recorded name to look-alikes. */
  edges: string[];
  candidateEdges: string[];
}

export interface LienFinding extends LienRecord {
  /** Every way this lien relates to the parcel. One lien can have several. */
  relations: LienRelation[];
}

/** Liens recorded by `date`, by lien ID. Released ones are included and marked inactive. */
export function liensOn(built: BuiltGraph, date: string): LienRecord[] {
  requireDate(date);
  return [...lienRecords(built, date)];
}

const lienRecords = remembered((built, date): LienRecord[] => {
  const { graph } = built;
  return liensOnRecord(built).filter((lien) => lien.recordedDate <= date).map((lien) => {
    const node = nodeId("lien", lien.id);
    const secured = edges(graph, node, "out", "SECURED_BY");
    const debtor = edges(graph, node, "out", "DEBTOR")[0]!;
    const debtorName = graph.getNodeAttribute(debtor.to, "label");
    // The name node exists when the debtor has no ID, or when its recorded spelling differs.
    const nameNode = nameNodeId("liens", lien.id);
    const hasName = graph.hasNode(nameNode);
    const candidates = hasName ? edges(graph, nameNode, "out", "POSSIBLE_SAME_AS") : [];
    return {
      lienId: lien.id, lienType: lien.lienType, holder: lien.holder, amountUsd: lien.amountUsd,
      recordedDate: lien.recordedDate, releasedDate: lien.releasedDate,
      active: lien.releasedDate === null || date < lien.releasedDate,
      securedParcelIds: secured.map((e) => plainId(e.to)),
      debtorId: graph.getNodeAttribute(debtor.to, "type") === "company" ? plainId(debtor.to) : null, debtorName,
      candidateIds: candidates.map((e) => plainId(e.to)), nameAsRecorded: hasName ? graph.getNodeAttribute(nameNode, "label") : debtorName,
      edges: [debtor.key, ...secured.map((e) => e.key)], candidateEdges: candidates.map((e) => e.key),
    };
  });
});

/** Liens by the parcels and companies they name, as graph IDs. */
const liensBySubject = remembered((built, date) => groupBy(lienRecords(built, date), (lien) => [
  ...lien.securedParcelIds.map((id) => nodeId("parcel", id)), ...[lien.debtorId, ...lien.candidateIds].flatMap((id) => (id ? nodeId("company", id) : [])),
]));

/** Liens recorded by `date` that relate to the parcel. Released ones are included and marked inactive. */
export function liensForParcel(built: BuiltGraph, parcelId: string, date: string): Answer<LienFinding[]> {
  requireDate(date);
  const { graph } = built;
  const parcel = requireNode(graph, "parcel", parcelId);
  const ownership = edges(graph, parcel, "out", "OWNED_BY").filter((e) => e.validFrom <= date);
  const owners = ownership.filter((e) => isInForce(e, date));
  const groups = owners.map((e) => ({ owner: e, ...controlGroup(plainId(e.to), holdingsAround(built, plainId(e.to), date)) }));

  const bySubject = liensBySubject(built, date);
  const companies = [...ownership.map((e) => e.to), ...groups.flatMap((g) => [...g.paths.keys()].map((id) => nodeId("company", id)))];
  const related = new Set([parcel, ...companies].flatMap((id) => bySubject.get(id) ?? []));
  const findings = [...related].sort((a, b) => (nodeId("lien", a.lienId) < nodeId("lien", b.lienId) ? -1 : 1)).flatMap((lien): LienFinding[] => {
    const relations: LienRelation[] = [];
    const keys = [...lien.edges];
    /** Ownership of the parcel that had ended by `date` but was in force when the lien was recorded. */
    const formerOwners = ownership.filter((e) => !isInForce(e, date) && isInForce(e, lien.recordedDate));

    if (lien.securedParcelIds.includes(parcelId)) relations.push({ type: "secured_by_parcel" });

    const { debtorId } = lien;
    if (debtorId !== null) {
      const ownerGroup = groups.find((g) => plainId(g.owner.to) === debtorId);
      const affiliateGroup = groups.find((g) => g.paths.has(debtorId));
      if (ownerGroup) {
        relations.push({ type: "owner", companyId: debtorId });
        keys.push(ownerGroup.owner.key);
      } else if (affiliateGroup) {
        const path = affiliateGroup.paths.get(debtorId)!;
        relations.push({ type: "affiliate", companyId: debtorId, path: toHoldings(path) });
        keys.push(affiliateGroup.owner.key, ...pathKeys(path, affiliateGroup.links));
      }
      for (const past of formerOwners.filter((e) => plainId(e.to) === debtorId)) {
        relations.push({ type: "former_owner", companyId: debtorId, ownedUntil: past.validTo! });
        keys.push(past.key);
      }
    }

    const former = formerOwners.filter((e) => lien.candidateIds.includes(plainId(e.to)));
    if (former.length > 0 || lien.candidateIds.some((id) => groups.some((g) => g.paths.has(id)))) {
      relations.push({
        type: "possible_match", nameAsRecorded: lien.nameAsRecorded, candidateCompanyIds: lien.candidateIds,
        formerOwners: former.map((e) => ({ companyId: plainId(e.to), ownedUntil: e.validTo! })),
      });
      keys.push(...lien.candidateEdges, ...former.map((e) => e.key));
    }
    return relations.length > 0 ? [{ ...lien, relations, edges: [...new Set(keys)] }] : [];
  });
  return answer(built, findings, [...owners.map((e) => e.key), ...findings.flatMap((f) => f.edges)],
    ["liens", "ownership", "company_relationships", "companies"], [parcel]);
}

// Documents

export interface DocumentOnRecord { docId: string; title: string; issuer: string; issuedOn: string }

const documentsByParcel = remembered((built) => groupBy(nodesOf(built, "document"), (d) => (d.parcelId ? [d.parcelId] : [])));

/** Documents whose header names the parcel, newest first. */
export function documentsAbout(built: BuiltGraph, parcelId: string): Answer<DocumentOnRecord[]> {
  const parcel = requireNode(built.graph, "parcel", parcelId);
  const documents = (documentsByParcel(built).get(parcelId) ?? [])
    .map(({ id, title, issuer, issuedOn }) => ({ docId: id, title, issuer, issuedOn }))
    .sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.docId.localeCompare(b.docId));
  return answer(built, documents, [], ["documents"], [parcel, ...documents.map((d) => nodeId("document", d.docId))]);
}

export type StatedClaim = DocumentClaim & { issuedOn: string; documentTitle: string; evidence: Evidence };

/** Everything documents state about a parcel, newest document first. */
export function claimsAbout(built: BuiltGraph, parcelId: string): Answer<StatedClaim[]> {
  const { graph } = built;
  const parcel = requireNode(graph, "parcel", parcelId);
  const about = edges(graph, parcel, "in", "ABOUT");
  const claims = about.map((e) => {
    const node = graph.getNodeAttributes(e.from);
    if (node.type !== "claim") throw new Error(`Not a claim: ${e.from}`);
    const document = graph.getNodeAttributes(nodeId("document", node.claim.docId));
    if (document.type !== "document") throw new Error(`Not a document: ${node.claim.docId}`);
    return { ...node.claim, issuedOn: document.issuedOn, documentTitle: document.title, evidence: evidenceOf(built, graph.edges(e.from), [e.from]) };
  }).sort((a, b) => b.issuedOn.localeCompare(a.issuedOn) || a.id.localeCompare(b.id));
  const keys = about.flatMap((e) => [e.key, ...graph.inEdges(e.from), ...graph.outEdges(e.from)]);
  return answer(built, claims, keys, ["documents"], [parcel]);
}

/** More records than this cannot be read in a diagram. */
const MAX_CONNECTED = 400;

/**
 * Every record joined to the parcel by any chain of records. Districts, uses and the companies' names stay in, but
 * the chain stops at districts and uses, because those join every property to every other.
 */
export function connectedTo({ graph }: BuiltGraph, parcelId: string): Evidence {
  const nodes = new Set([requireNode(graph, "parcel", parcelId)]);
  const found = new Set<string>();
  for (const node of nodes) {
    if (["district", "use"].includes(graph.getNodeAttribute(node, "type"))) continue;
    graph.forEachEdge(node, (key, _edge, from, to) => {
      if (nodes.size >= MAX_CONNECTED && !(nodes.has(from) && nodes.has(to))) return;
      found.add(key);
      nodes.add(from).add(to);
    });
  }
  // What each district allows is wanted too.
  for (const node of [...nodes]) {
    if (graph.getNodeAttribute(node, "type") !== "district") continue;
    graph.forEachOutEdge(node, (key, _edge, _from, to) => { found.add(key); nodes.add(to); });
  }
  return { nodes: [...nodes], edges: [...found] };
}

/** The nodes and edges behind an answer, ready to draw. */
export function subgraph({ graph }: BuiltGraph, evidence: Evidence) {
  const edgeKeys = evidence.edges.filter((key) => graph.hasEdge(key));
  const nodes = new Set([...evidence.nodes.filter((id) => graph.hasNode(id)), ...edgeKeys.flatMap((key) => graph.extremities(key))]);
  return {
    nodes: [...nodes].map((id) => ({ id, ...graph.getNodeAttributes(id) })),
    edges: edgeKeys.map((id) => ({ id, from: graph.source(id), to: graph.target(id), ...graph.getEdgeAttributes(id) })),
  };
}
