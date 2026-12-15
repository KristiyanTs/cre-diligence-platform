import type { BuiltGraph } from "../core/graph.ts";
import { recordOf } from "../core/queries.ts";
import type { EntityMatch } from "../server/contract.ts";
import { findEntities } from "./entities.ts";
import { asksAboutSeveralParcels, namesUse } from "./router.ts";
import { parcelName } from "./facts.ts";

/** "Does Larkspur Capital control the owner?" names a company and still means the property on screen. */
const pointsHere = /\b(this|here|its?|it's|the (property|building|site|parcel|land|lot|place|owner)('s)?)\b(?! (of|that|which|whose)\b)/i;
/** Here "it" stands for nothing. */
const emptyIt = /\b(is it|it is|it's) (true|correct|right|possible|the case|known)\b/gi;
/** "What other buildings does the owner have?" asks about several, starting from this one. */
const startsHere = /\b(the|its) (current )?owner('s)?\b(?! of\b)/i;

/**
 * Adds the property on screen to a question that names none, such as "What about its liens?". A question
 * that names a parcel, asks about several, or is about something else on record stays as it was typed.
 */
export function aboutProperty(built: BuiltGraph, question: string, parcelId: string): { question: string; parcel: EntityMatch | null } {
  const found = findEntities(built, question);
  const namesOther = [...found.companies, ...found.unknownCompanies, ...found.districts, ...found.unknownDistricts, ...found.unknownLiens, ...found.officers,
    // The city holds a lien and also makes the zoning rules, so "Does the city allow shops?" is not about its lien.
    ...(namesUse(question) ? [] : found.lienReferences)].length > 0;
  const standsAlone = found.parcels.length + found.unknownParcels.length > 0 || (asksAboutSeveralParcels(question) && !startsHere.test(question))
    || (namesOther && !pointsHere.test(question.replace(emptyIt, " ")));
  if (standsAlone) return { question, parcel: null };
  return { question: `For ${parcelName(built, parcelId)}: ${question}`, parcel: { type: "parcel", id: parcelId, label: recordOf(built, "parcel", parcelId).label } };
}
