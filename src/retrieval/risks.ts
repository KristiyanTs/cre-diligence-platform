import { debtName, everydayUse } from "../core/everyday-words.ts";
import { nodeId, type BuiltGraph } from "../core/graph.ts";
import { claimsAbout, documentsAbout, liensForParcel, recordOf, subgraph, type LienFinding } from "../core/queries.ts";
import { uses as allUses } from "../core/registry.ts";
import { squash } from "../core/text.ts";
import { documentKind } from "../ingest/document-kind.ts";
import type { EvidencePack, Fact, ParcelRisks, Risk } from "../server/contract.ts";
import { lienStatementConflicts, zoningConflicts } from "./conflicts.ts";
import { claimFacts, lienFacts, parcelName, permissionFacts } from "./facts.ts";

// What an analyst should know about a parcel whether or not they ask. A question only finds what it is
// about, and the costly mistakes are the ones nobody thought to ask about. Computed from the graph alone.

/** The closest way each active lien relates to the parcel decides its title. */
function lienTitle(finding: LienFinding, parcelId: string): Pick<Risk, "kind" | "title"> {
  const name = debtName(finding.lienType);
  const lien = `$${finding.amountUsd.toLocaleString("en-US")} ${name}`;
  const has = (type: LienFinding["relations"][number]["type"]) => finding.relations.some((r) => r.type === type);
  if (finding.securedParcelIds.includes(parcelId)) return { kind: "lien", title: `${lien} on this property` };
  if (has("owner")) return { kind: "lien", title: `${lien} owed by the owner` };
  if (has("former_owner")) return { kind: "lien", title: `${lien} owed by a former owner` };
  if (has("affiliate")) return { kind: "affiliate_lien", title: `${lien} owed by another company in the owner's group` };
  return { kind: "possible_lien", title: `${lien} that may be the owner's. Only the name looks similar` };
}

function lienRisks(built: BuiltGraph, parcelId: string, today: string): Risk[] {
  const { facts } = lienFacts(built, parcelId, today);
  const risks = liensForParcel(built, parcelId, today).data.filter((finding) => finding.active).map((finding): Risk => ({
    ...lienTitle(finding, parcelId), subject: nodeId("lien", finding.lienId),
    facts: facts.filter((f) => f.id === `lien:${finding.lienId}:${parcelId}:${today}`),
  }));
  const unknownOwner = facts.filter((f) => f.id.includes(":owner-unknown:"));
  if (unknownOwner.length > 0) {
    risks.push({ kind: "missing_document", title: "No owner on record, so debts of the owner could not be checked", subject: `owner:${parcelId}`, facts: unknownOwner });
  }
  return risks;
}

function conflictRisks(built: BuiltGraph, parcelId: string, today: string): Risk[] {
  const toRisks = (set: ReturnType<typeof zoningConflicts>, title: string) => set.conflicts.map(({ positions }): Risk => {
    const cited = positions.flatMap((p) => p.citationIds);
    const facts = set.facts.filter((f) => cited.includes(f.id));
    // The document's statement is what is in dispute, so showing it covers the risk.
    return { kind: "conflict", title, subject: facts.flatMap((f) => f.evidence.nodes).find((n) => n.startsWith("claim:"))!, facts };
  });
  return [
    ...toRisks(zoningConflicts(built, parcelId, [], today), "The city's zoning register and a document disagree about the zoning"),
    ...toRisks(lienStatementConflicts(built, parcelId, today), "The owner says there are no debts, but the debt register shows one"),
  ];
}

function permissionRisks(built: BuiltGraph, parcelId: string, today: string): Risk[] {
  const byPermission = (permission: string) => allUses.flatMap((use) => {
    const facts = permissionFacts(built, parcelId, use, today).facts.filter((f) => f.text.includes(` is ${permission}`));
    return facts.length > 0 ? [{ use: everydayUse[use], facts }] : [];
  });
  const risk = (kind: Risk["kind"], found: ReturnType<typeof byPermission>, rest: string): Risk[] => (found.length === 0 ? []
    : [{ kind, title: `${rest}: ${found.map((f) => f.use).join(", ")}`, subject: `permission:${parcelId}`, facts: found.flatMap((f) => f.facts) }]);
  return [
    ...risk("prohibited_use", byPermission("prohibited"), "Not allowed here"),
    ...risk("conditional_use", byPermission("conditional"), "Needs the city's approval"),
  ];
}

function documentRisks(built: BuiltGraph, parcelId: string): Risk[] {
  const all = claimFacts(built, parcelId, ["zoning", "covenant", "owner_statement", "mitigation"]).facts;
  const risks = claimsAbout(built, parcelId).data.flatMap((claim): Risk[] => {
    const facts = all.filter((f) => f.id === `claim:${claim.id}`);
    const subject = nodeId("claim", claim.id);
    if (claim.kind === "covenant") {
      const banned = claim.prohibitedUses.map((use) => everydayUse[use]).join(", ");
      return [{ kind: "covenant", title: banned ? `A signed restriction bans: ${banned}` : "A signed restriction limits the use", subject, facts }];
    }
    if (claim.kind === "unread") return [{ kind: "unread", title: `Read this yourself: "${squash(claim.quote)}"`, subject, facts }];
    if (claim.kind !== "mitigation" || claim.status === "completed") return [];
    const standing = claim.status === "outstanding" ? "Not done when the report was written" : "Nothing shows this was done";
    return [{ kind: "unfinished_work", title: `${standing}: "${squash(claim.quote)}"`, subject, facts }];
  });
  // A report states the work and that it is still open in separate sentences. One line shows the first, with every source.
  const groups = new Map<string, Risk>();
  for (const risk of risks) {
    const key = risk.kind === "unfinished_work" ? risk.title.split(":")[0]! : risk.subject;
    groups.set(key, { ...risk, ...groups.get(key), facts: [...(groups.get(key)?.facts ?? []), ...risk.facts] });
  }
  return [...groups.values()];
}

function missingRisks(built: BuiltGraph, parcelId: string): Risk[] {
  const kinds = documentsAbout(built, parcelId).data.map(documentKind);
  const missing = [
    ...(kinds.includes("inspection") ? [] : ["inspection report"]), ...(kinds.includes("zoning") ? [] : ["zoning disclosure"]),
  ];
  return missing.map((name) => ({ kind: "missing_document", title: `No ${name} on file`, subject: `missing:${parcelId}:${name}`, facts: [] }));
}

/** Everything to check about one parcel, in the order an analyst would want to hear it. */
export function parcelRisks(built: BuiltGraph, parcelId: string, today: string): ParcelRisks {
  const liens = lienRisks(built, parcelId, today);
  const risks = [
    ...liens.filter((r) => r.kind === "lien"), ...conflictRisks(built, parcelId, today), ...liens.filter((r) => r.kind !== "lien"),
    ...documentRisks(built, parcelId), ...permissionRisks(built, parcelId, today), ...missingRisks(built, parcelId),
  ];
  return withGraph(built, { parcel: { id: parcelId, label: parcelName(built, parcelId), address: recordOf(built, "parcel", parcelId).address }, risks });
}

function withGraph(built: BuiltGraph, { parcel, risks }: Omit<ParcelRisks, "graph">): ParcelRisks {
  const facts = risks.flatMap((r) => r.facts);
  return { parcel, risks, graph: subgraph(built, {
    nodes: [nodeId("parcel", parcel.id), ...facts.flatMap((f) => f.evidence.nodes)], edges: [...new Set(facts.flatMap((f) => f.evidence.edges))],
  }) };
}

const shows = (fact: Fact, { subject }: Risk) =>
  fact.evidence.nodes.includes(subject) || fact.id.startsWith(`${subject}:`);

/** The risks of the parcels a question names that its answer does not already show, as of `today`. */
export function risksNotShown(built: BuiltGraph, pack: EvidencePack, today: string): ParcelRisks[] {
  const named = pack.entities.filter((e) => e.type === "parcel").map((e) => e.id).sort().map((id) => parcelRisks(built, id, today));
  return named.flatMap(({ parcel, risks }) => {
    const left = risks.filter((risk) => !pack.facts.some((fact) => shows(fact, risk))
      && !(risk.kind === "missing_document" && pack.missing.some((m) => m.startsWith(`${risk.title.replace(" on file", "")} for ${parcel.label}`))));
    return left.length > 0 ? [withGraph(built, { parcel, risks: left })] : [];
  });
}
