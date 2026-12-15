import type { DocumentClaim, SourceDocument } from "../core/documents.ts";
import { gapsIn, type BuiltGraph } from "../core/graph.ts";
import { claimsAbout, districtsOnRecord, documentsAbout, isOnRecord, linkedCompanies, ownersOn, ownershipPeriods, parcelsOnRecord, parcelsOwnedBy, QueryInputError } from "../core/queries.ts";
import { isIsoDate, uses as allUses, type Issue, type RegistryName } from "../core/registry.ts";
import { documentKind } from "../ingest/document-kind.ts";
import type { AskedUse, EvidencePack, Fact, Passage, RetrievalResult } from "../server/contract.ts";
import { combineConflicts, lienStatementConflicts, zoningConflicts, type ConflictSet } from "./conflicts.ts";
import { chooseAsOf, dayBefore, findDates, type AsOfChoice, type DateRange } from "./dates.ts";
import { findEntities, type FoundEntities } from "./entities.ts";
import {
  claimFacts, combine, companyLienFacts, companyLinkFacts, companyName, companyParcelFacts, controlFacts, controlHistoryFacts, districtFacts, documentFacts, lienFacts,
  namedLienFacts, officerFacts, ownerFacts, ownershipHistoryFacts, ownershipStartFacts, parcelName, permissionFacts, permissionHistoryFacts, propertyBelowFacts,
  propertyFacts, remainingLienFacts, zoningFacts, zoningHistoryFacts, type FactSet,
} from "./facts.ts";
import { readPlainUseQuestion } from "./plain-use-question.ts";
import { routeQuestion, type RoutePlan, type Topic } from "./router.ts";
import type { SearchIndex, SearchResult } from "./search.ts";

export interface RetrievalDependencies {
  built: BuiltGraph;
  documents: SourceDocument[];
  index: SearchIndex;
}

export interface RetrievalRequest {
  question: string;
  /** The date of the registry extract. Records are treated as complete up to this day. */
  registryDate: string;
  /** The date the analyst picked on the page. Used when the question names none. */
  chosenDate?: string | null;
}

const PASSAGE_LIMIT = 8;
/** With several parcels each is searched on its own, so one long report cannot crowd out the others. */
const PASSAGES_PER_PARCEL = 4;

/** More properties than this in one answer would be a list, which the first screen shows better. */
const MAX_PARCELS = 25;

const unique = <T>(items: T[]) => [...new Set(items)];

const allParcelIds = (built: BuiltGraph) => parcelsOnRecord(built).map((p) => p.id);

/** With thousands on record, "What other buildings does the owner have?" is about the owner's group, not about every parcel. */
const coversGroupOnly = (built: BuiltGraph, { parcels, companies }: FoundEntities) => parcels.length + companies.length > 0 && allParcelIds(built).length > MAX_PARCELS;

/** The parcels named, and those of every company linked by stakes to a company named or to an owner of a parcel named. */
function groupParcels(built: BuiltGraph, entities: FoundEntities, dates: string[]): string[] {
  const named = entities.parcels.map((p) => p.id);
  const linked = dates.flatMap((date) => [...entities.companies.map((c) => c.id), ...named.flatMap((id) => ownersOn(built, id, date).data.map((o) => o.companyId))]
    .flatMap((id) => [...linkedCompanies(built, id, date)]));
  return unique([...named, ...parcelsOwnedBy(built, unique(linked), dates)]).sort();
}

/** Parcels the answer is about: those named, or else those owned by the companies named or by companies they control. */
function subjectParcels(built: BuiltGraph, entities: FoundEntities, plan: RoutePlan, dates: string[]): string[] {
  if (plan.scope === "rules" || plan.scope === "liens") return [];
  if (plan.scope === "all") return coversGroupOnly(built, entities) ? groupParcels(built, entities, dates) : allParcelIds(built);
  if (entities.parcels.length > 0) return entities.parcels.map((p) => p.id);
  const ids = entities.companies.map((c) => c.id);
  const controlled = ids.flatMap((id) => dates.flatMap((date) => propertyBelowFacts(built, id, date).controlledParcelIds));
  return unique([...parcelsOwnedBy(built, ids, dates), ...controlled]).sort();
}

// Facts

/** `today` is the date of the registry extract. */
interface Lookup { built: BuiltGraph; plan: RoutePlan; when: AsOfChoice; today: string }

const wants = (plan: RoutePlan, ...topics: Topic[]) => plan.wantsEverything || topics.some((t) => plan.topics.has(t));

/** "Before the building is occupied" in a question about inspections does not ask about zoning. */
const asksWhatIsAllowed = (plan: RoutePlan) => plan.route !== "text" && (wants(plan, "zoning", "permission", "development") || plan.uses.length > 0);

function parcelFacts({ built, plan, when, today }: Lookup, parcelId: string): FactSet {
  const sets: FactSet[] = [];
  const asksPast = plan.historical || when.dates.some((date) => date !== today);
  // Past dates never stand alone: today's position is stated next to them.
  const dates = unique([...when.dates, today]);

  if (wants(plan, "ownership", "control", "officer", "lien")) {
    for (const date of plan.topics.has("ownership") ? dates : when.dates) {
      sets.push(ownerFacts(built, parcelId, date));
      for (const owner of ownersOn(built, parcelId, date).data) {
        sets.push(controlFacts(built, owner.companyId, date));
        if (wants(plan, "control", "officer")) sets.push(officerFacts(built, owner.companyId, !plan.topics.has("officer")));
      }
    }
    if (asksPast && plan.topics.has("ownership")) sets.push(ownershipHistoryFacts(built, parcelId, dates), ownershipStartFacts(built, parcelId));
  }
  if (wants(plan, "property")) sets.push(propertyFacts(built, parcelId));
  if (wants(plan, "issuer")) sets.push(documentFacts(built, parcelId));
  if (wants(plan, "lien")) for (const date of dates) sets.push(lienFacts(built, parcelId, date));
  if (asksWhatIsAllowed(plan)) {
    for (const date of dates) sets.push(zoningFacts(built, parcelId, date));
    if (asksPast) sets.push(zoningHistoryFacts(built, parcelId, dates));
    const uses = plan.uses.length > 0 ? plan.uses : wants(plan, "permission", "development") ? [...allUses] : [];
    for (const use of uses) {
      for (const date of dates) sets.push(permissionFacts(built, parcelId, use, date));
      if (asksPast) sets.push(permissionHistoryFacts(built, parcelId, use, today));
    }
  }
  sets.push(claimFacts(built, parcelId, claimKinds(plan)));
  return combine(sets);
}

function claimKinds(plan: RoutePlan): DocumentClaim["kind"][] {
  const kinds: DocumentClaim["kind"][] = [];
  if (asksWhatIsAllowed(plan)) kinds.push("zoning", "covenant");
  if (wants(plan, "lien")) kinds.push("owner_statement");
  if (plan.topics.has("condition") || (plan.route === "both" && asksWhatIsAllowed(plan))) kinds.push("finding", "mitigation");
  if (plan.topics.has("document")) kinds.push("zoning", "covenant", "owner_statement", "finding", "mitigation");
  return unique(kinds);
}

/** How the owners of several named parcels relate, for questions such as "are A and F under common ownership?". */
function ownerLinkFacts({ built, plan, when }: Lookup, parcelIds: string[]): FactSet {
  if (plan.scope !== "named" || !wants(plan, "ownership", "control", "lien")) return combine([]);
  return combine(when.dates.flatMap((date) => {
    const owners = unique(parcelIds.flatMap((id) => ownersOn(built, id, date).data.map((o) => o.companyId)));
    return owners.flatMap((id, i) => owners.slice(i + 1).map((other) => companyLinkFacts(built, id, other, date)));
  }));
}

function companyFacts({ built, plan, when, today }: Lookup, entities: FoundEntities, parcelIds: string[]): FactSet {
  const ids = entities.companies.map((c) => c.id);
  const asksPast = plan.historical || when.dates.some((date) => date !== today);
  const dates = unique([...when.dates, today]);
  const sets = ids.flatMap((id, i) => [
    ...dates.flatMap((date) => [
      controlFacts(built, id, date),
      ...(wants(plan, "lien") ? [companyLienFacts(built, id, date)] : []),
      ...ids.slice(i + 1).map((other) => companyLinkFacts(built, id, other, date)),
      ...(entities.parcels.length > 0
        // A named company next to a named parcel: how it relates to whoever owns the parcel.
        ? parcelIds.flatMap((p) => ownersOn(built, p, date).data).filter((o) => !ids.includes(o.companyId)).map((o) => companyLinkFacts(built, id, o.companyId, date))
        : [propertyBelowFacts(built, id, date)]),
      ...(wants(plan, "ownership") ? [companyParcelFacts(built, id, date, today)] : []),
    ]),
    ...(entities.parcels.length > 0 ? [] : when.dates.flatMap((date) => relatedCompanyFacts(built, plan, id, date))),
    ...(asksPast && plan.topics.has("control") ? [controlHistoryFacts(built, id, dates)] : []),
    ...(wants(plan, "officer", "control") ? [officerFacts(built, id, !wants(plan, "officer"))] : []),
  ]);
  return combine(sets);
}

/** Who else belongs to the company's group, and what those companies own. */
function relatedCompanyFacts(built: BuiltGraph, plan: RoutePlan, companyId: string, date: string): FactSet[] {
  if (!wants(plan, "ownership", "control")) return [];
  const linked = [...linkedCompanies(built, companyId, date)].filter((id) => id !== companyId).sort();
  return [
    ...linked.map((id) => companyLinkFacts(built, companyId, id, date)),
    ...parcelsOwnedBy(built, [companyId, ...linked], [date]).map((parcelId) => ownerFacts(built, parcelId, date)),
  ];
}

function gatherFacts(lookup: Lookup, entities: FoundEntities, parcelIds: string[]): FactSet {
  const { built, plan, when } = lookup;
  const sets = [companyFacts(lookup, entities, parcelIds), ownerLinkFacts(lookup, parcelIds), ...parcelIds.map((id) => parcelFacts(lookup, id))];
  // With every parcel in scope the lien already appears where it applies, and the rest are added below.
  const lienSubjects = plan.scope === "named" ? parcelIds : [];
  if (entities.lienReferences.length > 0 && plan.scope !== "all" && (plan.scope === "liens" || wants(plan, "lien"))) {
    sets.push(...when.dates.map((date) => namedLienFacts(built, entities.lienReferences, lienSubjects, date)));
  }
  // Some liens relate to no parcel. A question about all liens must still show them.
  if (plan.scope === "all" && wants(plan, "lien")) sets.push(remainingLienFacts(built, combine(sets).facts, when.asOf));
  if (plan.scope === "rules" || asksWhatIsAllowed(plan)) {
    sets.push(...when.dates.flatMap((date) => entities.districts.map((d) => districtFacts(built, d, plan.uses, date))));
  }
  return combine(sets);
}

/** Checked as of today, because today's records are in every answer, whatever date the question names. */
function gatherConflicts({ built, plan, today }: Lookup, parcelIds: string[]): ConflictSet {
  return combineConflicts(parcelIds.flatMap((id) => [
    ...(asksWhatIsAllowed(plan) ? [zoningConflicts(built, id, plan.uses, today)] : []),
    ...(wants(plan, "lien") ? [lienStatementConflicts(built, id, today)] : []),
  ]));
}

// Gaps

const fileNames: Record<RegistryName | "documents", string> = {
  parcels: "parcel registry", companies: "company registry", ownership: "ownership registry",
  company_relationships: "company relationships registry", zoning_assignments: "zoning registry",
  permitted_uses: "permitted uses registry", liens: "lien registry", documents: "documents",
};

function describeGap({ file, row, recordId, message }: Issue): string {
  const place = row === 0 ? "" : file === "documents" ? `, page ${row}` : `, row ${row}`;
  const record = recordId && !message.startsWith(recordId) ? ` (${recordId})` : "";
  return `Problem in the ${fileNames[file]}${place}${record}: ${message.replace(/\.$/, "")}. This answer may be incomplete.`;
}

const recorded = "ownership, company control and officers, liens, zoning, permitted uses, lot and building size and existing use";

/** What the question needs and the data lacks, in words the analyst can act on. */
function findMissing({ built, plan }: Lookup, entities: FoundEntities, documents: SourceDocument[], parcelIds: string[], documentYears: string[]) {
  const needsCondition = plan.topics.has("condition") || (plan.route === "both" && asksWhatIsAllowed(plan));
  const about = new Map(parcelIds.map((id) => [id, documentsAbout(built, id).data]));
  const unread = needsCondition ? parcelIds.filter((id) =>
    !about.get(id)!.some((d) => documentKind(d) === "inspection") && claimFacts(built, id, ["finding", "mitigation"]).facts.length === 0) : [];
  // A document of a kind the app does not know may be the report that seems to be missing.
  const others = new Map(unread.map((id) => [id, about.get(id)!.filter((d) => documentKind(d) === "other")]));
  const uninspected = unread.filter((id) => others.get(id)!.length === 0);
  // A misprinted parcel ID hides a report, so "no inspection report" must not stand alone beside one.
  const misfiled = documents.filter((d) => d.parcelId !== null && !isOnRecord(built, "parcel", d.parcelId) && documentKind(d) !== "zoning")
    .map((d) => ` "${d.title}" of ${d.issuedOn} names an unknown parcel, "${d.parcelId}", and may belong to it.`).join("");
  const missing = uninspected.map((id) => `No inspection report for ${parcelName(built, id)}, so its environmental and building condition cannot be determined.${misfiled}`);
  const warnings = unread.filter((id) => others.get(id)!.length > 0).map((id) =>
    `No document for ${parcelName(built, id)} was recognized as an inspection report, but ${others.get(id)!.map((d) => `"${d.title}" of ${d.issuedOn}`).join(" and ")} may be one. Read it before relying on this answer.`);

  if (plan.notRecorded.length > 0) missing.push(`The registries do not record ${plan.notRecorded.join(" or ")}. They record ${recorded}.`);
  else if (plan.topics.size === 0 && plan.uses.length === 0 && !plan.wantsEverything) {
    missing.push(`This question matches nothing the registries record. They record ${recorded}. Only the documents were searched.`);
  }
  // With a parcel named, the rest of the question is still answered.
  missing.push(...entities.unknownLiens.map((id) => `${id} is not in the lien registry.`), ...entities.unknownDistricts.map((code) => `${code} is not a zoning district on record.`));
  const wantedYears = plan.route === "graph" ? [] : documentYears.filter((year) =>
    !documents.some((d) => d.issuedOn.startsWith(year) && (d.parcelId === null || parcelIds.includes(d.parcelId))));
  missing.push(...wantedYears.map((year) => `No document issued in ${year} for ${parcelIds.map((id) => parcelName(built, id)).join(", ")}.`));
  if (plan.topics.has("permission") || plan.topics.has("development") || plan.topics.has("zoning")) {
    missing.push(...plan.unsupportedUses.map((use) =>
      `The use rules have no category for "${use}". They cover ${allUses.map((u) => u.replaceAll("_", " ")).join(", ")}.`));
  }
  return {
    missing, warnings,
    /** Nothing in the documents can answer a question that only documents could. */
    nothingToRead: plan.route === "text" && parcelIds.length > 0
      && (uninspected.length === parcelIds.length || (documentYears.length > 0 && wantedYears.length === documentYears.length)),
  };
}

async function findPassages(question: string, index: SearchIndex, parcelIds: string[]): Promise<{ passages: Passage[]; warnings: string[] }> {
  if (parcelIds.length < 2) return index.search(question, { parcelIds, limit: PASSAGE_LIMIT });
  const results = [];
  for (const id of parcelIds) results.push(await index.search(question, { parcelIds: [id], limit: PASSAGES_PER_PARCEL }));
  return {
    passages: [...new Map(results.flatMap((r) => r.passages).map((p) => [p.id, p])).values()],
    warnings: unique(results.flatMap((r) => r.warnings)),
  };
}

/** Documents about these parcels that gave the graph no statement. Nothing else would bring up their text. */
function unreadPassages(built: BuiltGraph, parcelIds: string[], index: SearchIndex): Passage[] {
  return parcelIds.flatMap((id) => {
    const read = new Set(claimsAbout(built, id).data.map((c) => c.docId));
    return documentsAbout(built, id).data.filter((d) => !read.has(d.docId)).flatMap((d) => index.passagesOf(d.docId, PASSAGES_PER_PARCEL));
  });
}

/**
 * Puts the passages behind the document statements first. Search ranks by wording, so on its own it can
 * miss the one sentence that states a required repair, although the graph already points to it.
 */
function withGraphPassages({ passages, warnings }: SearchResult, facts: Fact[], unread: Passage[], index: SearchIndex): SearchResult {
  const quoted = facts.flatMap((f) => f.sources).flatMap((s) => (s.kind === "document" ? index.passageWith(s) ?? [] : []));
  const merged = new Map<string, Passage>();
  for (const p of [...quoted, ...unread, ...passages]) {
    merged.set(p.id, { ...p, matchedBy: unique([...(merged.get(p.id)?.matchedBy ?? []), ...p.matchedBy]) });
  }
  return { passages: [...merged.values()], warnings };
}

/** The dates a named company owned a named parcel, for "while it owned the site". */
const ownedWhile = (built: BuiltGraph, { parcels, companies }: FoundEntities, today: string): DateRange[] =>
  parcels.flatMap((parcel) => companies.flatMap((company) => ownershipPeriods(built, parcel.id, company.id).filter((period) => period.from <= today)
    .map(({ from, to }) => ({ from, to: to && to <= today ? dayBefore(to) : today, text: `the time ${company.label} owned ${parcel.label}` }))));

/** The one question whose answer the registry states outright: whether a use is allowed on a parcel today. */
function askedUse({ plan, when, today }: Lookup, entities: FoundEntities): AskedUse | null {
  const isToday = !plan.duringOwnership && when.dates.every((date) => date === today);
  const [parcel] = entities.parcels, [use] = plan.uses;
  const plain = use ? readPlainUseQuestion(entities.withoutParcels, use) : null;
  return plain && isToday && plan.scope === "named" && parcel && use && plan.unsupportedUses.length === 0
    && entities.parcels.length === 1 && plan.uses.length === 1 && entities.companies.length === 0 && entities.districts.length === 0
    ? { parcelId: parcel.id, use, ...plain } : null;
}

/** Collects the evidence for one question, or stops when no model call could help. */
export async function retrieve({ question, registryDate: today, chosenDate = null }: RetrievalRequest, { built, documents, index }: RetrievalDependencies): Promise<RetrievalResult> {
  for (const date of [today, chosenDate]) if (date !== null && !isIsoDate(date)) throw new QueryInputError(`Not a valid date (YYYY-MM-DD): ${date}`);
  if (chosenDate !== null && chosenDate > today) {
    throw new QueryInputError(`The records end on ${today}. Choose that date or an earlier one, not ${chosenDate}.`);
  }
  const entities = findEntities(built, question);
  const dates = findDates(entities.withoutParcels, today);
  const plan = routeQuestion(question, entities);
  const when = chooseAsOf(dates.ranges.length === 0 && plan.duringOwnership ? ownedWhile(built, entities, today) : dates.ranges, today, chosenDate);
  const pack: EvidencePack = {
    question, asOf: when.asOf, route: plan.route, routeReason: `${plan.reason} ${when.reason}`,
    entities: [...entities.parcels, ...entities.companies],
    facts: [], passages: [], conflicts: [], missing: [], warnings: when.warnings,
  };
  const stop = (status: "not_found" | "needs_clarification" | "insufficient_evidence", message: string, changes: Partial<EvidencePack> = {}): RetrievalResult =>
    ({ kind: "stopped", status, message, pack: { ...pack, ...changes } });

  const hasSubject = entities.parcels.length + entities.companies.length > 0;
  if (entities.unknownParcels.length > 0) {
    const unreadable = gapsIn(built, ["parcels"]).map(describeGap);
    return stop("not_found", `${entities.unknownParcels.join(", ")} ${entities.unknownParcels.length > 1 ? "are" : "is"} not in the parcel registry.`,
      { warnings: [...pack.warnings, ...unreadable] });
  }
  if (entities.unknownCompanies.length > 0) {
    return stop("not_found", `${entities.unknownCompanies.join(", ")} ${entities.unknownCompanies.length > 1 ? "are" : "is"} not in the company registry.`,
      { route: "none", warnings: [...pack.warnings, ...gapsIn(built, ["companies"]).map(describeGap)] });
  }
  if (entities.unknownLiens.length + entities.unknownDistricts.length > 0 && !hasSubject) {
    const unknown = [
      ...entities.unknownLiens.map((id) => `${id} is not in the lien registry.`),
      ...entities.unknownDistricts.map((code) => `${code} is not a zoning district on record. Districts on record: ${districtsOnRecord(built).map((d) => d.id).join(", ")}.`),
    ];
    const files: RegistryName[] = [...(entities.unknownLiens.length > 0 ? ["liens" as const] : []), ...(entities.unknownDistricts.length > 0 ? ["permitted_uses" as const] : [])];
    return stop("not_found", unknown.join(" "), { route: "none", warnings: [...pack.warnings, ...gapsIn(built, files).map(describeGap)] });
  }
  if (dates.unclear.length > 0) {
    return stop("needs_clarification", `"${dates.unclear.join('", "')}" is not a clear date. Write it as year-month-day, for example 2019-07-01.`, { route: "none" });
  }
  if (plan.clarification) return stop("needs_clarification", plan.clarification);

  const lookup: Lookup = { built, plan, when, today };
  const parcelIds = subjectParcels(built, entities, plan, when.dates);
  if (parcelIds.length > MAX_PARCELS) {
    return stop("needs_clarification", `This question covers ${parcelIds.length.toLocaleString("en-US")} properties, too many for one answer. Use the list on the first screen to find the ones with a problem, or name a property here.`);
  }
  const { missing, warnings, nothingToRead } = findMissing(lookup, entities, documents, parcelIds, dates.documentYears);
  pack.warnings = [...pack.warnings, ...warnings];
  if (plan.scope === "all" && coversGroupOnly(built, entities)) {
    pack.warnings.push("This covers the properties named and those of linked companies, not every property on record. Use the list on the first screen to look through all of them.");
  }
  const needsParcel = !plan.wantsEverything && (plan.route === "text" || asksWhatIsAllowed(plan));
  if ((plan.scope === "named" || hasSubject) && parcelIds.length === 0 && needsParcel) {
    const names = entities.companies.map((c) => companyName(built, c.id)).join(", ");
    const message = `No parcel owned by ${names}, or by a company it controls, was found in these records as of ${when.asOf}, so there is no property to check.`;
    return stop("insufficient_evidence", message, { missing: [...missing, message], warnings: [...pack.warnings, ...gapsIn(built, ["ownership", "companies", "parcels"]).map(describeGap)] });
  }
  if (nothingToRead) {
    return stop("insufficient_evidence", `This cannot be determined. ${missing.join(" ")}`,
      { missing, warnings: [...pack.warnings, ...gapsIn(built, ["documents"]).map(describeGap)] });
  }

  const found = gatherFacts(lookup, entities, parcelIds);
  const conflicts = gatherConflicts(lookup, parcelIds);
  const { facts, gaps } = combine([found, conflicts]);
  const searched = plan.route === "graph" ? { passages: [], warnings: [] }
    : withGraphPassages(await findPassages(question, index, parcelIds), facts, unreadPassages(built, parcelIds, index), index);
  const complete: EvidencePack = {
    ...pack, facts, passages: searched.passages, conflicts: conflicts.conflicts, missing,
    warnings: unique([...pack.warnings, ...searched.warnings, ...gaps.map(describeGap)]),
  };
  if (facts.length === 0 && complete.passages.length === 0) {
    const message = "Nothing in the registries or documents matches this question.";
    return { kind: "stopped", status: "insufficient_evidence", message, pack: { ...complete, missing: [...missing, message] } };
  }
  return { kind: "evidence", pack: complete, asksUse: askedUse(lookup, entities) };
}
