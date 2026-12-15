import type { Claim, Fact, GraphView, Passage, QueryResponse } from "../server/contract.ts";
import type { GraphNode } from "./wording.ts";

// Decides where each claim, fact and passage of an answer goes, so that each appears once.

export interface FactGroup { title: string; facts: Fact[] }

export interface ArrangedAnswer {
  mainClaims: Claim[];
  otherClaims: Claim[];
  /** Key facts straight from the records, unless a difference between sources already states them. */
  keyGroups: FactGroup[];
  /** True when a key fact is left out of `keyGroups` because a difference states it. */
  keyFactsInConflicts: boolean;
  /** Text aimed at an AI. Always shown, apart from the findings. */
  suspicious: Passage[];
  /** Facts that nothing above shows or cites. */
  otherGroups: FactGroup[];
  /** Passages that nothing above cites. Those no fact was taken from come first: their text is new to the reader. */
  passages: Passage[];
  /** Source numbers in reading order. A source keeps its number wherever it is cited. */
  numbers: Map<string, number>;
}

type Input = Pick<QueryResponse, "claims"> & {
  pack: Pick<QueryResponse["pack"], "asOf" | "facts" | "passages" | "conflicts">;
  graph: GraphView;
};

const groupTitles = [
  "Liens", "Allowed and prohibited uses", "Repairs and environmental work", "Ownership", "Zoning", "Statements in documents", "Other records",
] as const;
type GroupTitle = (typeof groupTitles)[number];

/** The claim node behind a fact taken from a document. */
export function claimBehind(fact: Fact, graph: GraphView): Extract<GraphNode, { type: "claim" }>["claim"] | null {
  const node = graph.nodes.find((n) => n.type === "claim" && fact.evidence.nodes.includes(n.id));
  return node?.type === "claim" ? node.claim : null;
}

const titleByPrefix: Record<string, GroupTitle> = {
  lien: "Liens", liens: "Liens", permission: "Allowed and prohibited uses", district: "Allowed and prohibited uses",
  history: "Allowed and prohibited uses", owner: "Ownership", control: "Ownership", link: "Ownership", zoning: "Zoning",
};

function groupOf(fact: Fact, graph: GraphView): GroupTitle {
  const claim = claimBehind(fact, graph);
  if (claim?.kind === "covenant") return "Allowed and prohibited uses";
  if (claim?.kind === "unread") return claim.topic === "lien" ? "Liens" : claim.topic === "work" ? "Repairs and environmental work" : "Allowed and prohibited uses";
  if (claim?.kind === "mitigation") return "Repairs and environmental work";
  if (claim) return "Statements in documents";
  return titleByPrefix[fact.id.split(":")[0] ?? ""] ?? "Other records";
}

/** Prohibitions first, and liens already released by the answer's date last. */
function urgency(fact: Fact, graph: GraphView, asOf: string): number {
  const isReleased = graph.nodes.some((n) =>
    n.type === "lien" && fact.evidence.nodes.includes(n.id) && n.releasedDate !== null && n.releasedDate <= asOf);
  if (isReleased) return 2;
  const prohibits = claimBehind(fact, graph)?.kind === "covenant" || graph.edges.some((e) =>
    e.type === "PERMITS" && e.permission === "prohibited" && fact.evidence.edges.includes(e.id));
  return prohibits ? 0 : 1;
}

function group(facts: Fact[], graph: GraphView, asOf: string): FactGroup[] {
  const sorted = facts.toSorted((a, b) => urgency(a, graph, asOf) - urgency(b, graph, asOf));
  return groupTitles
    .map((title) => ({ title, facts: sorted.filter((fact) => groupOf(fact, graph) === title) }))
    .filter(({ facts: inGroup }) => inGroup.length > 0);
}

export function arrangeAnswer({ claims, pack, graph }: Input): ArrangedAnswer {
  const mainClaims = claims.filter((claim) => claim.main);
  const otherClaims = claims.filter((claim) => !claim.main);
  const citedBy = (list: Claim[]) => list.flatMap((claim) => claim.citations.map((citation) => citation.id));
  const inConflicts = pack.conflicts.flatMap((conflict) => conflict.positions.flatMap((position) => position.citationIds));
  const cited = new Set([...inConflicts, ...citedBy(claims)]);

  // A claim is the AI's wording, so a key fact it cites is still shown. A difference is written by code from the facts it cites.
  const keyFacts = pack.facts.filter((fact) => fact.key);
  const keyGroups = group(keyFacts.filter((fact) => !inConflicts.includes(fact.id)), graph, pack.asOf);
  const otherGroups = group(pack.facts.filter((fact) => !fact.key && !cited.has(fact.id)), graph, pack.asOf);
  const suspicious = pack.passages.filter((passage) => passage.suspicious);
  const rest = pack.passages.filter((passage) => !passage.suspicious && !cited.has(passage.id));
  const isQuoted = (passage: Passage) => passage.matchedBy.includes("graph");
  const passages = [...rest.filter((p) => !isQuoted(p)), ...rest.filter(isQuoted)];

  const idsIn = (groups: FactGroup[]) => groups.flatMap(({ facts }) => facts.map((fact) => fact.id));
  const readingOrder = [
    ...inConflicts, ...citedBy(mainClaims), ...idsIn(keyGroups), ...citedBy(otherClaims),
    ...suspicious.map((p) => p.id), ...idsIn(otherGroups), ...passages.map((p) => p.id),
  ];
  return {
    mainClaims, otherClaims, keyGroups, suspicious, otherGroups, passages,
    keyFactsInConflicts: keyFacts.some((fact) => inConflicts.includes(fact.id)),
    numbers: new Map([...new Set(readingOrder)].map((id, index) => [id, index + 1])),
  };
}
