import type { DocumentClaim, UnreadTopic } from "../core/documents.ts";
import { gapsIn, isInForce, nodeId, type BuiltGraph } from "../core/graph.ts";
import {
  claimsAbout, companiesBelow, companyLink, controlChangeDates, controlOf, documentsAbout, evidenceOf, isOnRecord, liensForParcel, liensOn, linkedCompanies,
  liensOnRecord, otherStartDates, ownershipPeriods, ownersOn, parcelsOnRecord, parcelsOwnedBy, permissionIn, recordOf, sharedOfficers, sourcesOf, zoningOn, zoningTimeline,
  type Answer, type Evidence, type Holding, type LienFinding, type LienRecord, type LienRelation, type PermissionResult, type StatedClaim,
} from "../core/queries.ts";
import { nameDifference } from "../core/company-names.ts";
import { uses as allUses, type Issue, type Use } from "../core/registry.ts";
import { squash } from "../core/text.ts";
import type { Fact } from "../server/contract.ts";

// Turns query results into exact sentences. A fact never says more than the records do:
// "none found in these records", not "none exist".

/** Facts, plus the unreadable records that might have changed them. */
export interface FactSet { facts: Fact[]; gaps: Issue[] }

export const combine = (sets: FactSet[]): FactSet => ({
  facts: [...new Map(sets.flatMap((s) => s.facts).map((f) => [f.id, f])).values()],
  gaps: [...new Set(sets.flatMap((s) => s.gaps))],
});

const fact = (built: BuiltGraph, id: string, text: string, evidence: Evidence): Fact =>
  // A name such as "Harbor Co." at the end of a sentence already brings the period.
  ({ id, text: text.replace(/(?<!\.)\.\.(?!\.)/g, "."), key: false, evidence, sources: sourcesOf(built, evidence) });

/** A fact that can decide the answer on its own. Code always shows it, whatever the model writes. */
const keyFact = (...args: Parameters<typeof fact>): Fact => ({ ...fact(...args), key: true });

const parcelLabel = (built: BuiltGraph, id: string) => recordOf(built, "parcel", id).label;
export const parcelName = (built: BuiltGraph, id: string) => `${parcelLabel(built, id)} (${id})`;
export const companyName = (built: BuiltGraph, id: string) => recordOf(built, "company", id).label;
const districtName = (built: BuiltGraph, id: string) => recordOf(built, "district", id).label;
const nameOfUse = (use: Use) => use.replaceAll("_", " ");
const money = (amount: number) => `$${amount.toLocaleString("en-US")}`;
const list = (items: string[]) => items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
const incomplete = (gaps: Issue[]) =>
  gaps.length > 0 ? " Some records could not be read or have problems, so this may be incomplete." : "";

// Ownership and control

export function ownerFacts(built: BuiltGraph, parcelId: string, date: string): FactSet {
  const { data, evidence, gaps } = ownersOn(built, parcelId, date);
  const parcel = parcelName(built, parcelId);
  if (data.length === 0) {
    return { facts: [fact(built, `owner:${parcelId}:none:${date}`, `No owner of ${parcel} was found in these records as of ${date}.${incomplete(gaps)}`, evidence)], gaps };
  }
  const facts = data.map((owner) => {
    const { status } = recordOf(built, "company", owner.companyId);
    const parts = [
      `As of ${date}, the registry records ${owner.name} as the owner of ${parcel}, since ${owner.since}${owner.until ? ` and until ${owner.until}` : ""}.`,
      owner.nameAsRecorded === owner.name ? "" : `The deed spells the name "${owner.nameAsRecorded}". The company ID identifies the owner.`,
      status !== "active" ? `The company registry lists ${owner.name} as ${status}.` : "",
      data.length > 1 ? `The registry lists ${data.length} owners for this date, so ownership needs review.` : "",
    ];
    return fact(built, `owner:${parcelId}:${owner.companyId}:${date}`, parts.filter(Boolean).join(" "), evidence);
  });
  return { facts, gaps };
}

/** Owners not in force on any of the `covered` dates, read on the day each ownership started. */
export function ownershipHistoryFacts(built: BuiltGraph, parcelId: string, covered: string[]): FactSet {
  return combine(otherStartDates(built, parcelId, "OWNED_BY", covered).map((date) => ownerFacts(built, parcelId, date)));
}

/** Where the ownership record of a parcel begins, so that no earlier owner listed is not read as no earlier owner. */
export function ownershipStartFacts(built: BuiltGraph, parcelId: string): FactSet {
  const first = otherStartDates(built, parcelId, "OWNED_BY", []).sort()[0];
  if (!first) return { facts: [], gaps: [] };
  const { evidence, gaps } = ownersOn(built, parcelId, first);
  return { facts: [fact(built, `owner:${parcelId}:first`, `The ownership records of ${parcelName(built, parcelId)} start on ${first}. They name no owner before that date.${incomplete(gaps)}`, evidence)], gaps };
}

/** The parcels a company owns by its own deed, or that it owns none, and those it owned and gave up. */
export function companyParcelFacts(built: BuiltGraph, companyId: string, date: string, today: string): FactSet {
  const owned = parcelsOwnedBy(built, [companyId], [date]);
  const gaps = gapsIn(built, ["ownership"]);
  const past = parcelsOnRecord(built).flatMap(({ id }) =>
    ownershipPeriods(built, id, companyId).filter((period) => period.to !== null && period.to <= today).map((period) => ownerFacts(built, id, period.from)));
  const none = fact(built, `owns:${companyId}:none:${date}`,
    `${companyName(built, companyId)} is not recorded as the owner of any parcel as of ${date}.${incomplete(gaps)}`, evidenceOf(built, [], [nodeId("company", companyId)]));
  return combine([...owned.map((id) => ownerFacts(built, id, date)), ...past, { facts: owned.length === 0 ? [none] : [], gaps }]);
}

const describePath = (built: BuiltGraph, path: Holding[]) =>
  list(path.map((h) => `${companyName(built, h.parentId)} owns ${h.percent}% of ${companyName(built, h.childId)}`));

export function controlFacts(built: BuiltGraph, companyId: string, date: string): FactSet {
  const { data, evidence, gaps } = controlOf(built, companyId, date);
  const name = companyName(built, companyId);
  const inPath = (h: Holding) => data.path.some((p) => p.parentId === h.parentId && p.childId === h.childId);
  const otherStakes = data.directOwners.filter((h) => !inPath(h));
  const path = describePath(built, data.path);
  const parts: string[] = [];
  if (data.status === "controlled") {
    parts.push(`As of ${date}, ${companyName(built, data.topCompanyId!)} controls ${name}: ${path}.`);
    if (data.path.some((h) => h.percent <= 50)) parts.push("Control here comes from stakes held by companies in the same group, added together.");
  } else if (data.status === "circular") {
    parts.push(`As of ${date}, the recorded ownership of ${name} is circular: ${path}. No top company can be identified from these records.`);
  } else if (data.status === "contradictory") {
    parts.push(`As of ${date}, the records name more than one unrelated company in control of ${name}, which cannot all be right: ${path}. No top company can be identified.`);
  } else {
    parts.push(`No company controlling ${name} was found in these records as of ${date}.${incomplete(gaps)}`);
  }
  if (otherStakes.length > 0) {
    parts.push(`${data.status === "independent" ? "Recorded stakes" : "Other recorded stakes"}: ${describePath(built, otherStakes)}.`);
    if (data.status === "independent") parts.push("A stake of 50% or less is a link, not control.");
  }
  if (data.directOwners.length > 0 && data.unrecordedPercent > 0) parts.push(`The holder of the remaining ${data.unrecordedPercent}% is not recorded.`);
  return { facts: [fact(built, `control:${companyId}:${date}`, parts.join(" "), evidence)], gaps };
}

/** Control on days between the `covered` dates when a recorded stake began or ended, where the result differs. */
export function controlHistoryFacts(built: BuiltGraph, companyId: string, covered: string[]): FactSet {
  const result = (date: string) => JSON.stringify(controlOf(built, companyId, date).data);
  const seen = new Set(covered.map(result));
  const last = [...covered].sort().at(-1)!;
  const dates = controlChangeDates(built, companyId).filter((date) => date < last).filter((date) => {
    const isNew = !seen.has(result(date));
    seen.add(result(date));
    return isNew;
  });
  return combine(dates.map((date) => controlFacts(built, companyId, date)));
}

/** Parcels of the companies this one controls, each with the path of control. A minority stake is named as such. */
export function propertyBelowFacts(built: BuiltGraph, companyId: string, date: string): FactSet & { controlledParcelIds: string[] } {
  const { data, gaps } = companiesBelow(built, companyId, date);
  const name = companyName(built, companyId);
  const controlledParcelIds: string[] = [];
  const facts = data.flatMap((below) => parcelsOwnedBy(built, [below.companyId], [date]).map((parcelId) => {
    const owner = companyName(built, below.companyId);
    const path = describePath(built, below.path);
    if (below.controlled) controlledParcelIds.push(parcelId);
    const text = below.controlled
      ? `As of ${date}, ${name} controls ${owner}, the recorded owner of ${parcelName(built, parcelId)}: ${path}.`
      : `As of ${date}, these records do not show that ${name} controls ${owner}, the recorded owner of ${parcelName(built, parcelId)}: ${path}. A stake of 50% or less is a link, not control.`;
    const ownership = ownersOn(built, parcelId, date).evidence.edges;
    return fact(built, `property:${companyId}:${parcelId}:${date}`, text, evidenceOf(built, [...below.edges, ...ownership]));
  }));
  return { facts, gaps, controlledParcelIds };
}

/** What the company registry lists. Entries carry no dates. `sharedOnly` leaves out officers no other company lists. */
export function officerFacts(built: BuiltGraph, companyId: string, sharedOnly = false): FactSet {
  const name = companyName(built, companyId);
  const { officers } = recordOf(built, "company", companyId);
  const shared = sharedOfficers(built, companyId);
  const gaps = gapsIn(built, ["companies"]);
  if (sharedOnly && shared.length === 0) return { facts: [], gaps: [] };
  const parts = [
    officers.length > 0 ? `The company registry lists ${list(officers)} as ${officers.length > 1 ? "officers" : "an officer"} of ${name}.` : `The company registry lists no officers for ${name}.`,
    ...shared.map(({ officer, companyIds }) => `${list(companyIds.map((id) => companyName(built, id)))} also ${companyIds.length > 1 ? "list" : "lists"} ${officer}.`),
    shared.length > 0 ? "A shared officer name is a lead to follow up, not evidence of control, and it may be two people with the same name." : "",
  ];
  const companies = [companyId, ...shared.flatMap((s) => s.companyIds)].map((id) => nodeId("company", id));
  return { facts: [fact(built, `officers:${companyId}`, parts.filter(Boolean).join(" "), evidenceOf(built, [], companies))], gaps };
}

// Property details

const squareFeet = (area: number) => `${area.toLocaleString("en-US")} square feet`;

/** Size and present use. The registry gives them without a date. */
export function propertyFacts(built: BuiltGraph, parcelId: string): FactSet {
  const { address, lotAreaSqft, buildingAreaSqft, existingUse } = recordOf(built, "parcel", parcelId);
  const text = `The parcel registry records ${parcelName(built, parcelId)} at ${address} with a lot area of ${squareFeet(lotAreaSqft)}, a building area of ${squareFeet(buildingAreaSqft)} ` +
    `and the existing use "${existingUse}". It gives no date for these details, and an existing use is not a permission.`;
  return { facts: [fact(built, `details:${parcelId}`, text, evidenceOf(built, [], [nodeId("parcel", parcelId)]))], gaps: gapsIn(built, ["parcels"]) };
}

export function companyLinkFacts(built: BuiltGraph, a: string, b: string, date: string): FactSet {
  const { data, evidence, gaps } = companyLink(built, a, b, date);
  const [nameA, nameB] = [companyName(built, a), companyName(built, b)];
  const text = data.controlPath
    ? `As of ${date}, ${nameA} and ${nameB} are linked through common control: ${describePath(built, data.controlPath)}.`
    : data.anyPath
      ? `As of ${date}, ${nameA} and ${nameB} are linked by recorded stakes, but the records do not show common control: ${describePath(built, data.anyPath)}.`
      : `No ownership link between ${nameA} and ${nameB} was found in these records as of ${date}.${incomplete(gaps)}`;
  return { facts: [fact(built, `link:${[a, b].sort().join(":")}:${date}`, text, evidence)], gaps };
}

// Zoning

const permissionText: Record<PermissionResult, string> = {
  by_right: "allowed by right", conditional: "conditional, so it needs a specific approval", prohibited: "prohibited",
  no_rule: "not covered by any use rule on file, so whether it is allowed cannot be determined",
  contradictory: "subject to rules on file that contradict each other, so whether it is allowed cannot be determined",
};
export const describePermission = (permission: PermissionResult) => permissionText[permission];

export function zoningFacts(built: BuiltGraph, parcelId: string, date: string): FactSet {
  const { data, evidence, gaps } = zoningOn(built, parcelId, date);
  const parcel = parcelName(built, parcelId);
  if (data.length === 0) {
    return { facts: [fact(built, `zoning:${parcelId}:none:${date}`, `No zoning district for ${parcel} was found in these records as of ${date}.${incomplete(gaps)}`, evidence)], gaps };
  }
  const review = data.length > 1 ? ` The registry lists ${data.length} districts for this date, so the zoning needs review.` : "";
  return {
    facts: data.map((z) => fact(built, `zoning:${parcelId}:${z.district}:${date}`,
      `As of ${date}, the registry zones ${parcel} as ${districtName(built, z.district)}, since ${z.since} under ordinance ${z.ordinanceRef}.${review}`, evidence)),
    gaps,
  };
}

/** Districts not in force on any of the `covered` dates. */
export function zoningHistoryFacts(built: BuiltGraph, parcelId: string, covered: string[]): FactSet {
  return combine(otherStartDates(built, parcelId, "ZONED_AS", covered).map((date) => zoningFacts(built, parcelId, date)));
}

/** What the registry's rules say about a use on one date. */
export function permissionFacts(built: BuiltGraph, parcelId: string, use: Use, date: string): FactSet {
  const { data, gaps } = zoningTimeline(built, parcelId, use);
  const parcel = parcelName(built, parcelId);
  const periods = data.filter((p) => isInForce({ validFrom: p.from, validTo: p.to }, date));
  if (periods.length === 0) {
    const text = `Whether ${nameOfUse(use)} was or is allowed on ${parcel} as of ${date} cannot be determined: no zoning district is recorded for that date.`;
    return { facts: [keyFact(built, `permission:${parcelId}:${use}:none:${date}`, text, evidenceOf(built, [], [nodeId("parcel", parcelId)]))], gaps };
  }
  return {
    facts: periods.map((p) => keyFact(built, `permission:${parcelId}:${use}:${p.district}:${date}`,
      `As of ${date}, under the registry's ${p.district} zoning of ${parcel}, ${nameOfUse(use)} is ${permissionText[p.permission]}.`, evidenceOf(built, p.edges))),
    gaps,
  };
}

/** Earlier periods, each marked as history so it is not read as today's position. */
export function permissionHistoryFacts(built: BuiltGraph, parcelId: string, use: Use, today: string): FactSet {
  const { data, gaps } = zoningTimeline(built, parcelId, use);
  const ended = data.filter((p) => p.to !== null && p.to <= today);
  return {
    facts: ended.map((p) => fact(built, `history:${parcelId}:${use}:${p.district}:${p.from}`,
      `From ${p.from} until ${p.to} (end date not included), under ${p.district} zoning of ${parcelName(built, parcelId)}, ${nameOfUse(use)} was ${permissionText[p.permission]}. This is history and does not show what is allowed today.`,
      evidenceOf(built, p.edges))),
    gaps,
  };
}

/** What a district allows, whichever parcel it applies to. Null when the registry does not know the district. */
export function districtFact(built: BuiltGraph, district: string, use: Use, date: string): (Answer<PermissionResult> & { fact: Fact }) | null {
  if (!isOnRecord(built, "district", district)) return null;
  const result = permissionIn(built, district, use, date);
  const text = `As of ${date}, the registry's use rules for ${districtName(built, district)} make ${nameOfUse(use)} ${permissionText[result.data]}.`;
  return { ...result, fact: keyFact(built, `district:${district}:${use}:${date}`, text, result.evidence) };
}

export function districtFacts(built: BuiltGraph, district: string, uses: Use[], date: string): FactSet {
  const results = (uses.length > 0 ? uses : allUses).map((use) => districtFact(built, district, use, date)).filter((r) => r !== null);
  return combine(results.map((r) => ({ facts: [r.fact], gaps: r.gaps })));
}

// Liens

const lienKind = (type: string) => /lien|judgment|mortgage/i.test(type) ? type : `${type} lien`;

function lienOpening(lien: LienRecord, date: string): string {
  const status = lien.active ? "active" : "released";
  const debtor = lien.debtorId ? lien.debtorName : `"${lien.debtorName}" (no company ID)`;
  const released = lien.releasedDate === null ? ""
    : lien.active ? ` It was released later, on ${lien.releasedDate}.`
      : ` It was released on ${lien.releasedDate} and is not an active claim.`;
  return `As of ${date}, ${lien.lienId} is ${/^[aeiou]/.test(status) ? "an" : "a"} ${status} ${money(lien.amountUsd)} ${lienKind(lien.lienType)} held by ${lien.holder} against ${debtor}, recorded ${lien.recordedDate}.${released}`;
}

const candidateText = (built: BuiltGraph, name: string, candidateIds: string[]) =>
  `The recorded debtor name "${name}" ${candidateIds.every((id) => companyName(built, id) === name) ? "is also the name of a company on record" : `resembles ${list(candidateIds.map((id) => companyName(built, id)))}`}. This is a possible match by name only, not a confirmed one, and needs review.`;

/** One sentence per way the lien relates to the parcel, each keeping its legal weight. */
function relationText(built: BuiltGraph, relation: LienRelation, finding: LienFinding, parcelId: string): string {
  const parcel = parcelLabel(built, parcelId);
  const securesParcel = finding.securedParcelIds.includes(parcelId);
  switch (relation.type) {
    case "secured_by_parcel":
      return `It is secured by ${parcel}.`;
    case "owner":
      return `The debtor is the owner of ${parcel}.${finding.securedParcelIds.length > 0 ? "" : ` No parcel is recorded as security, so whether it attaches to ${parcel} needs legal review.`}`;
    case "former_owner":
      return `The debtor owned ${parcel} when the lien was recorded, until ${relation.ownedUntil}.${securesParcel ? "" : ` It may still attach to ${parcel} and needs legal review.`}`;
    case "affiliate":
      return `The debtor is an affiliate of the owner of ${parcel} through common control: ${describePath(built, relation.path)}.${securesParcel ? "" : ` This is exposure through an affiliate, not a claim on ${parcel}.`}`;
    case "possible_match": {
      const former = relation.formerOwners.map(({ companyId, ownedUntil }) =>
        ` ${companyName(built, companyId)} owned ${parcel} when the lien was recorded, until ${ownedUntil}, so if it is the debtor the lien may still attach to ${parcel}.`);
      return `${candidateText(built, relation.nameAsRecorded, relation.candidateCompanyIds)}${former.join("")}`;
    }
  }
}

function securityText(built: BuiltGraph, securedParcelIds: string[], parcelId: string | null): string {
  const others = securedParcelIds.filter((id) => id !== parcelId);
  if (others.length === 0) return "";
  const not = parcelId && !securedParcelIds.includes(parcelId) ? `, not by ${parcelLabel(built, parcelId)}` : "";
  return `It is secured by ${list(others.map((id) => parcelName(built, id)))}${not}.`;
}

export function lienFact(built: BuiltGraph, finding: LienFinding, parcelId: string, date: string): Fact {
  const text = [
    lienOpening(finding, date),
    ...finding.relations.map((relation) => relationText(built, relation, finding, parcelId)),
    securityText(built, finding.securedParcelIds, parcelId),
  ].filter(Boolean).join(" ");
  return keyFact(built, `lien:${finding.lienId}:${parcelId}:${date}`, text, evidenceOf(built, finding.edges, [nodeId("parcel", parcelId)]));
}

export function lienFacts(built: BuiltGraph, parcelId: string, date: string): FactSet {
  const { data, evidence, gaps } = liensForParcel(built, parcelId, date);
  const parcel = parcelName(built, parcelId);
  const facts = data.map((finding) => lienFact(built, finding, parcelId, date));
  const owners = ownersOn(built, parcelId, date);
  if (owners.data.length === 0) {
    const text = `Liens against the owner of ${parcel} and its affiliates could not be checked as of ${date}, because no owner is recorded for that date.`;
    facts.push(keyFact(built, `liens:${parcelId}:owner-unknown:${date}`, text, owners.evidence));
  }
  const listed = new Set(data.map((f) => f.lienId));
  const minority = combine(owners.data.map((o) => minorityLinkedLiens(built, parcelId, o.companyId, listed, date)));
  const isDirect = (f: LienFinding) => f.active && f.relations.some((r) => r.type === "secured_by_parcel" || r.type === "owner");
  if (!data.some(isDirect)) {
    const subject = owners.data.length > 0 ? `secured by ${parcel} or recorded against its current owner` : `secured by ${parcel}`;
    const others = data.some((f) => f.active) || minority.facts.length > 0 ? " Other active liens that may matter are listed separately." : "";
    const ownerEvidence = evidenceOf(built, owners.evidence.edges, evidence.nodes.slice(0, 1));
    facts.unshift(keyFact(built, `liens:${parcelId}:none:${date}`, `No active lien ${subject} was found in these records as of ${date}.${others}${incomplete(gaps)}`, ownerEvidence));
  }
  return { facts: [...facts, ...minority.facts], gaps };
}

/** Active liens of companies joined to the owner only by stakes that do not amount to control. */
function minorityLinkedLiens(built: BuiltGraph, parcelId: string, ownerId: string, listed: Set<string>, date: string): FactSet {
  const linked = linkedCompanies(built, ownerId, date);
  const sets = liensOn(built, date).filter((l) => l.active && !listed.has(l.lienId) && l.debtorId !== null && linked.has(l.debtorId)).map((lien): FactSet => {
    const { data, evidence, gaps } = companyLink(built, ownerId, lien.debtorId!, date);
    if (data.controlPath || !data.anyPath) return { facts: [], gaps };
    const parcel = parcelLabel(built, parcelId);
    const text = [
      lienOpening(lien, date),
      `The debtor is linked to the owner of ${parcel} by recorded stakes that do not show common control: ${describePath(built, data.anyPath)}. This is a link only, not a claim on ${parcel}.`,
      securityText(built, lien.securedParcelIds, parcelId),
    ].filter(Boolean).join(" ");
    return { facts: [keyFact(built, `lien:${lien.lienId}:${parcelId}:link:${date}`, text, evidenceOf(built, [...lien.edges, ...evidence.edges]))], gaps };
  });
  return combine(sets);
}

function recordFact(built: BuiltGraph, lien: LienRecord, id: string, relation: string, date: string, edges: string[] = []): Fact {
  const candidates = lien.candidateIds.length > 0 ? candidateText(built, lien.nameAsRecorded, lien.candidateIds) : "";
  const text = [lienOpening(lien, date), relation, candidates, securityText(built, lien.securedParcelIds, null)].filter(Boolean).join(" ");
  return keyFact(built, id, text, evidenceOf(built, [...lien.edges, ...lien.candidateEdges, ...edges]));
}

/** Liens against a company, against companies under common control with it, and possible name matches. */
export function companyLienFacts(built: BuiltGraph, companyId: string, date: string): FactSet {
  const name = companyName(built, companyId);
  const liens = liensOn(built, date);
  const gaps = gapsIn(built, ["liens", "company_relationships", "companies"]);
  const facts = liens.flatMap((lien) => {
    const id = `lien:${lien.lienId}:${companyId}:${date}`;
    if (lien.debtorId === companyId) return [recordFact(built, lien, id, "", date)];
    const link = lien.debtorId ? companyLink(built, companyId, lien.debtorId, date) : null;
    if (link?.data.controlPath) {
      return [recordFact(built, lien, id, `The debtor is an affiliate of ${name} through common control: ${describePath(built, link.data.controlPath)}. The lien is not recorded against ${name}.`, date, link.evidence.edges)];
    }
    if (link?.data.anyPath) {
      return [recordFact(built, lien, id, `The debtor is linked to ${name} by recorded stakes that do not show common control: ${describePath(built, link.data.anyPath)}. The lien is not recorded against ${name}.`, date, link.evidence.edges)];
    }
    if (lien.candidateIds.includes(companyId)) return [recordFact(built, lien, id, "", date)];
    const affiliate = lien.candidateIds.map((candidate) => ({ candidate, link: companyLink(built, companyId, candidate, date) })).find((c) => c.link.data.controlPath);
    return affiliate ? [recordFact(built, lien, id, `${companyName(built, affiliate.candidate)} is an affiliate of ${name} through common control.`, date, affiliate.link.evidence.edges)] : [];
  });
  if (!liens.some((l) => l.active && l.debtorId === companyId)) {
    facts.unshift(keyFact(built, `liens:${companyId}:none:${date}`,
      `No active lien recorded against ${name} was found in these records as of ${date}.${incomplete(gaps)}`, evidenceOf(built, [], [nodeId("company", companyId)])));
  }
  return { facts, gaps };
}

/**
 * Liens named by ID or holder. With parcels, each lien that has no recorded link to a parcel says so,
 * because leaving it out would read as if the question had been missed.
 */
export function namedLienFacts(built: BuiltGraph, references: string[], parcelIds: string[], date: string): FactSet {
  const isNamed = (lien: { lienId: string; holder: string }) => references.includes(lien.lienId) || references.includes(lien.holder);
  const onDate = liensOn(built, date).filter(isNamed);
  const later = liensOnRecord(built).filter((l) => isNamed({ lienId: l.id, holder: l.holder }) && l.recordedDate > date);
  const gaps = gapsIn(built, ["liens"]);
  const notYet = later.map((l) => keyFact(built, `lien:${l.id}:later:${date}`,
    `${l.id} was recorded on ${l.recordedDate}, so it was not yet on record as of ${date}.`, evidenceOf(built, [], [nodeId("lien", l.id)])));
  if (parcelIds.length === 0) return { facts: [...onDate.map((lien) => recordFact(built, lien, `lien:${lien.lienId}:${date}`, "", date)), ...notYet], gaps };

  const linked = new Map(parcelIds.map((id) => [id, new Set(liensForParcel(built, id, date).data.map((l) => l.lienId))]));
  const unlinked = onDate.flatMap((lien) => {
    const without = parcelIds.filter((id) => !linked.get(id)!.has(lien.lienId));
    if (without.length === 0) return [];
    const owners = without.flatMap((id) => ownersOn(built, id, date).data).filter((o) => nameDifference(o.name, lien.debtorName) !== null);
    const relation = `These records show no claim by it on ${list(without.map((id) => parcelName(built, id)))}: the parcel is not its security, and its debtor is not recorded as the owner, ` +
      `a company under common control with the owner, or an owner at the time.` +
      owners.map((o) => ` The debtor's name is close to ${o.name}, the owner, but they are separate companies in the registry.`).join("");
    return [recordFact(built, lien, `lien:${lien.lienId}:unlinked:${date}`, relation, date)];
  });
  return { facts: [...unlinked, ...notYet], gaps };
}

/** Liens that none of the given facts rest on, so a question about all liens leaves none out. */
export function remainingLienFacts(built: BuiltGraph, facts: Fact[], date: string): FactSet {
  const listed = new Set(facts.flatMap((f) => f.evidence.nodes));
  const rest = liensOn(built, date).filter((l) => !listed.has(nodeId("lien", l.lienId)));
  return { facts: rest.map((lien) => recordFact(built, lien, `lien:${lien.lienId}:${date}`, "", date)), gaps: gapsIn(built, ["liens"]) };
}

// Documents

const unreadSubject: Record<UnreadTopic, string> = {
  restriction: "a possible restriction", zoning: "zoning", lien: "liens or other claims", work: "work that may be required",
};
/** The kind of claim an uninterpreted sentence might have been. It is shown wherever that kind is. */
const couldBe: Record<UnreadTopic, DocumentClaim["kind"]> = { restriction: "covenant", zoning: "zoning", lien: "owner_statement", work: "mitigation" };

/** Covers what a document states. The sentence never repeats it as established fact. */
function claimText(claim: StatedClaim, document: string, parcel: string): string {
  const quote = `"${squash(claim.quote)}"`;
  switch (claim.kind) {
    case "zoning": return `${document} states that ${parcel} is in district ${claim.district}: ${quote}`;
    case "finding": return `${document} reports a finding for ${parcel}: ${quote}`;
    case "mitigation": return `${document} describes mitigation for ${parcel}, ${claim.status === "unknown" ? "without saying plainly whether it is complete" : `${claim.status} as of that date`}: ${quote}`;
    case "covenant": return `${document} states that covenant ${claim.instrumentRef} on ${parcel} prohibits ${list(claim.prohibitedUses.map(nameOfUse)) || "uses that could not be matched to a category"}: ${quote}`;
    case "unread": return `${document} mentions ${unreadSubject[claim.topic]} for ${parcel} in words the app could not interpret, so read them: ${quote}`;
    case "owner_statement": return `${document} records a statement by the owner of ${parcel}, which is the owner's claim and not a registry record: ${quote}`;
  }
}

export function claimFacts(built: BuiltGraph, parcelId: string, kinds: DocumentClaim["kind"][]): FactSet {
  const { data, gaps } = claimsAbout(built, parcelId);
  const facts = data.filter((claim) => kinds.includes(claim.kind === "unread" ? couldBe[claim.topic] : claim.kind)).map((claim) => {
    const text = claimText(claim, `The ${claim.documentTitle} dated ${claim.issuedOn} (page ${claim.page})`, parcelName(built, parcelId));
    const decides = claim.kind === "covenant" || claim.kind === "unread" || (claim.kind === "mitigation" && claim.status !== "completed");
    return (decides ? keyFact : fact)(built, `claim:${claim.id}`, text, claim.evidence);
  });
  return { facts, gaps };
}

/** Who issued each document about the parcel, and when. */
export function documentFacts(built: BuiltGraph, parcelId: string): FactSet {
  const { data, gaps } = documentsAbout(built, parcelId);
  return {
    facts: data.map((d, i) => fact(built, `document:${d.docId}`,
      `The ${d.title} for ${parcelName(built, parcelId)} was issued by ${d.issuer} on ${d.issuedOn}.${i === 0 && data.length > 1 ? " It is the latest document supplied for this parcel." : ""}`,
      evidenceOf(built, [], [nodeId("document", d.docId), nodeId("parcel", parcelId)]))),
    gaps,
  };
}
