import type { Evidence } from "../core/queries.ts";
import type { RegistryName, Source } from "../core/registry.ts";
import type { GraphView } from "../server/contract.ts";
import { edgeDetails, nodeDetails, nodeLabel, type GraphEdge } from "./wording.ts";

export const recordTitle: Record<RegistryName, string> = {
  parcels: "Parcel", companies: "Company", ownership: "Parcel ownership", company_relationships: "Company ownership",
  zoning_assignments: "Zoning", permitted_uses: "Use rule", liens: "Lien",
};

/** What the two ends of a relationship are in its registry row. Null when another field already says it. */
const endNames: Partial<Record<GraphEdge["type"], [from: string | null, to: string]>> = {
  OWNED_BY: ["Parcel", "Owner"], PARENT_OF: ["Owner", "Company owned"], ZONED_AS: ["Parcel", "District"], PERMITS: ["District", "Use"],
  DEBTOR: [null, "Debtor"], SECURED_BY: [null, "Secured by"], ALIAS_OF: ["Name as recorded", "Company"],
  POSSIBLE_SAME_AS: ["Name as recorded", "Possible match"],
};

const sameSource = (a: Source | null, b: Source) =>
  a?.kind === "registry" && b.kind === "registry" && a.file === b.file && a.row === b.row && a.recordId === b.recordId;

/** The fields of one registry record, read from the records and relationships behind a fact. */
export function recordFields(source: Source, evidence: Evidence, graph: GraphView): [string, string][] {
  const labelOf = (id: string) => {
    const node = graph.nodes.find((n) => n.id === id);
    return node ? nodeLabel(node) : id;
  };
  const fromNodes = graph.nodes
    .filter((node) => evidence.nodes.includes(node.id) && node.type !== "name" && sameSource(node.source, source))
    .flatMap(nodeDetails);
  const fromEdges = graph.edges
    .filter((edge) => evidence.edges.includes(edge.id) && sameSource(edge.source, source))
    .flatMap((edge): [string, string][] => {
      const [from, to] = endNames[edge.type] ?? [null, null];
      return [...(from ? [[from, labelOf(edge.from)] as [string, string]] : []), ...(to ? [[to, labelOf(edge.to)] as [string, string]] : []), ...edgeDetails(edge)];
    });
  const fields = [...fromNodes, ...fromEdges];
  return fields.filter(([name, value], i) => fields.findIndex((f) => f[0] === name && f[1] === value) === i);
}
