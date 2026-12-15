import type { NodeAttributes, EdgeAttributes } from "../core/graph.ts";
import type { Permission, RegistrySource, Issue, Source } from "../core/registry.ts";
import type { AnswerMode, AnswerStatus, Fact, GraphView, Passage, QueryResponse, Route } from "../server/contract.ts";

// Every internal code the page can meet, in words an analyst knows.

export type GraphNode = GraphView["nodes"][number];
export type GraphEdge = GraphView["edges"][number];
type EdgeType = EdgeAttributes["type"];

const statusText: Record<AnswerStatus, string> = {
  answered: "Answered",
  conflict: "Sources disagree",
  insufficient_evidence: "Not enough evidence",
  not_found: "Not found",
  needs_clarification: "More detail needed",
  model_error: "The answer could not be written",
};

type Outcome = Pick<QueryResponse, "status" | "mode" | "error">;

/** The AI answered, but a later check or correction failed. What is shown passed its checks and may be incomplete. */
export const isPartial = ({ status, mode, error }: Outcome) =>
  error !== null && status !== "model_error" && mode !== null && mode.kind !== "no_model";

export function statusLabel(outcome: Outcome): string {
  if (outcome.status !== "answered") return statusText[outcome.status];
  // Without a model nothing weighs the evidence, so "Answered" would claim too much.
  if (outcome.mode?.kind === "no_model") return "Evidence listed, no conclusion";
  return isPartial(outcome) ? "Partly answered" : statusText.answered;
}

export const modeText: Record<Exclude<AnswerMode["kind"], "no_model">, { badge: string; meaning: string }> = {
  live: { badge: "New answer", meaning: "Written by AI for this question." },
  recorded: { badge: "Saved answer", meaning: "Written by AI earlier and saved. No AI was used just now." },
};

export const routeText: Record<Route, string> = {
  graph: "Registry records",
  text: "Inspection reports and disclosures",
  both: "Registry records, inspection reports and disclosures",
  none: "Nothing was searched",
};

export const matchText: Record<Passage["matchedBy"][number], string> = {
  vector: "similar meaning",
  keyword: "matching words",
  graph: "a linked statement",
};

const permissionText: Record<Permission, string> = {
  by_right: "allowed by right",
  conditional: "needs conditional approval",
  prohibited: "prohibited",
};

export const nodeTypeText: Record<NodeAttributes["type"], string> = {
  parcel: "Parcel", company: "Company", name: "Name as recorded", district: "Zoning district",
  use: "Land use", lien: "Lien", document: "Document", claim: "Document statement",
};

/** Short wording for a line in the diagram. Reads from the arrow's start to its end. */
export function edgeLabel(edge: GraphEdge): string {
  if (edge.type === "PARENT_OF") return `owns ${edge.percent}% of`;
  if (edge.type === "PERMITS") {
    return { by_right: "allows by right", conditional: "allows with approval", prohibited: "prohibits" }[edge.permission];
  }
  const labels: Record<Exclude<EdgeType, "PARENT_OF" | "PERMITS">, string> = {
    OWNED_BY: "owned by", ZONED_AS: "zoned", DEBTOR: "owed by", SECURED_BY: "secured by",
    ALIAS_OF: "other spelling of", POSSIBLE_SAME_AS: "may be", STATES: "states", ABOUT: "about",
    STATES_ZONING: "gives zoning as", PROHIBITS: "prohibits",
  };
  return labels[edge.type];
}

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export const formatLongDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** Writes dates such as 2019-07-01 in words. Quoted text stays exactly as its source has it. */
export const plainDates = (text: string) => text.split(/("[^"]*"|“[^”]*”)/)
  .map((part, i) => (i % 2 === 1 ? part : part.replace(/(?<![\w-])\d{4}-\d\d-\d\d(?![\w-])/g, (date) => (Number.isNaN(Date.parse(date)) ? date : formatLongDate(date))))).join("");

/** The end date is the first day the record no longer applies. */
export function periodText(from: string, to: string | null): string {
  return to === null ? `since ${formatDate(from)}` : `from ${formatDate(from)}, ended ${formatDate(to)}`;
}

export function edgeSentence(edge: GraphEdge, labelOf: (nodeId: string) => string): string {
  const period = "validFrom" in edge ? ` (${periodText(edge.validFrom, edge.validTo)})` : "";
  return `${labelOf(edge.from)} ${edgeLabel(edge)} ${labelOf(edge.to)}${period}`;
}

export const formatMoney = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2, minimumFractionDigits: 0 });

/** The registry ID without its type. Same as in core/graph.ts, which would bring the graph library into the page. */
export const plainId = (graphId: string) => graphId.slice(graphId.indexOf(":") + 1);

/** Attribute names and values to show for a record. */
export function nodeDetails(node: GraphNode): [string, string][] {
  const id = plainId(node.id);
  switch (node.type) {
    case "parcel": return [["Parcel ID", id], ["Address", node.address]];
    case "company": return [["Company ID", id], ["Status", node.status]];
    case "name": return [["Meaning", "A name exactly as one record spells it"]];
    case "district": return [["District code", id]];
    case "use": return [];
    case "lien": return [
      ["Lien ID", id], ["Kind", node.lienType], ["Holder", node.holder], ["Amount", formatMoney(node.amountUsd)],
      ["Recorded", formatDate(node.recordedDate)],
      ["Released", node.releasedDate ? formatDate(node.releasedDate) : "No release on record"],
      ["Instrument", node.instrumentRef],
    ];
    case "document": return [["Issued by", node.issuer], ["Issued on", formatDate(node.issuedOn)]];
    case "claim": return claimDetails(node.claim);
  }
}

function claimDetails(claim: Extract<GraphNode, { type: "claim" }>["claim"]): [string, string][] {
  const foundBy: [string, string] = ["Found by", claim.method === "rule" ? "Text pattern" : "AI model"];
  switch (claim.kind) {
    case "zoning": return [["Zoning stated", claim.district], foundBy];
    case "covenant": return [
      ["Instrument", claim.instrumentRef],
      ["Uses prohibited", claim.prohibitedUses.map((use) => use.replaceAll("_", " ")).join(", ")], foundBy,
    ];
    case "mitigation": return [["Summary", claim.summary], ["Status", claim.status], foundBy];
    case "finding":
    case "owner_statement": return [["Summary", claim.summary], foundBy];
    case "unread": return [["Meaning", "Not interpreted by the app. Read the sentence"], foundBy];
  }
}

export function edgeDetails(edge: GraphEdge): [string, string][] {
  const details: [string, string][] = [];
  if (edge.type === "OWNED_BY") {
    details.push(["Name on the deed", edge.nameAsRecorded], ["Deed", edge.deedRef], ["Recorded", formatDate(edge.recordedDate)]);
  }
  if (edge.type === "PARENT_OF") details.push(["Share owned", `${edge.percent}%`]);
  if (edge.type === "PERMITS") details.push(["Permission", permissionText[edge.permission]]);
  if (edge.type === "ZONED_AS" || edge.type === "PERMITS") details.push(["Ordinance", edge.ordinanceRef]);
  if ("validFrom" in edge) {
    details.push(["In force from", formatDate(edge.validFrom)], ["Ended", edge.validTo ? formatDate(edge.validTo) : "Still in force"]);
  }
  return details;
}

const isJson = (file: RegistrySource["file"]) => file === "companies" || file === "permitted_uses";

export function registryPlace({ file, row, recordId, folder }: RegistrySource): string {
  const path = folder ? `${folder}/${file}` : file;
  return isJson(file) ? `${path}.json, entry ${row}, record ${recordId}` : `${path}.csv, line ${row}, record ${recordId}`;
}

const registerNames: Record<RegistrySource["file"], string> = {
  parcels: "Property register", companies: "Company register", ownership: "Ownership register", company_relationships: "Company register",
  zoning_assignments: "Zoning register", permitted_uses: "List of allowed uses", liens: "Debt register",
};

/** The name on the button that opens a source. Document titles come from the graph. */
export function sourceNames(sources: Source[], graph: GraphView): string[] {
  return [...new Set(sources.map((source) => {
    if (source.kind === "registry") return registerNames[source.file];
    const node = graph.nodes.find((n) => n.type === "document" && plainId(n.id) === source.docId);
    return `${node?.type === "document" ? node.title : source.docId}, page ${source.page}`;
  }))];
}

/**
 * One name for a whole statement, after the record that matters most in it: the rule for a statement about what is allowed,
 * or else the first record. Repeats get a number, so two buttons in a row never read the same.
 */
export function sourceLabels(facts: Pick<Fact, "sources">[], graph: GraphView): string[] {
  return numberRepeats(facts.map(({ sources }) => {
    const rule = sources.find((s) => s.kind === "registry" && s.file === "permitted_uses");
    return sourceNames(rule ? [rule] : sources, graph)[0] ?? "Source";
  }));
}

export const numberRepeats = (names: string[]) => names.map((name, i) => {
  const before = names.slice(0, i).filter((n) => n === name).length;
  return before === 0 ? name : `${name} (${before + 1})`;
});

export const passagePlace = (passage: Passage) => `${passage.documentTitle}, ${formatDate(passage.issuedOn)}, page ${passage.page}`;

export function issuePlace({ file, row, recordId }: Issue): string {
  if (file === "documents") return row > 0 ? `Documents, page ${row}` : "Documents";
  const name = `${file}.${isJson(file) ? "json" : "csv"}`;
  const place = row === 0 ? `${name}, whole file` : `${name}, ${isJson(file) ? "entry" : "line"} ${row}`;
  return recordId ? `${place}, record ${recordId}` : place;
}

/** A record's name in the diagram and in sentences. */
export const nodeLabel = (node: GraphNode) => (node.type === "claim" ? `Statement: ${node.label}` : node.label);

/** Shape and color per kind of record. The shape carries the same meaning as the color. */
export const nodeLook: Record<NodeAttributes["type"], { shape: string; color: string }> = {
  parcel: { shape: "rectangle", color: "#15803d" },
  company: { shape: "ellipse", color: "#1d4ed8" },
  name: { shape: "octagon", color: "#64748b" },
  district: { shape: "hexagon", color: "#7e22ce" },
  use: { shape: "diamond", color: "#a16207" },
  lien: { shape: "triangle", color: "#b91c1c" },
  document: { shape: "pentagon", color: "#0f766e" },
  claim: { shape: "vee", color: "#be185d" },
};
