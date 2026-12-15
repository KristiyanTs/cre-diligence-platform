import type { Use } from "../core/registry.ts";
import type { Route } from "../server/contract.ts";
import type { FoundEntities } from "./entities.ts";

export type Topic = "ownership" | "control" | "officer" | "lien" | "zoning" | "permission" | "development" | "property" | "condition" | "document" | "issuer";

export interface RoutePlan {
  route: Route;
  reason: string;
  topics: Set<Topic>;
  /** Asks for an overview, or whether a document is right, so every kind of record is looked up. */
  wantsEverything: boolean;
  /** What the question asks about that the registries do not record, e.g. "rent". */
  notRecorded: string[];
  uses: Use[];
  /** Uses named in the question for which the registry has no rules, e.g. "hotel". */
  unsupportedUses: string[];
  /** What to look up: what the question names, every parcel, only a district's use rules, or only the liens named. */
  scope: "named" | "all" | "rules" | "liens";
  /** Asks about the past, so earlier owners and districts matter. */
  historical: boolean;
  /** Asks about the time a named company owned the parcel, e.g. "while it owned the site". */
  duringOwnership: boolean;
  /** Set when the question cannot be answered without more detail. */
  clarification: string | null;
}

const topicWords: Record<Topic, RegExp> = {
  ownership: /\b(own(s|ed|er|ers|ership|ing)?|title|deeds?|landlord|bought|purchased|acquired|sold|holds? the)\b/i,
  control: /\b(controls?|controlled|controlling|parents?|affiliat\w*|subsidiar\w*|sister compan\w*|shareholders?|stakes?|beneficial|related compan\w*|holding compan\w*|behind|in charge|linked|connected)\b/i,
  officer: /\b(officers?|directors?|executives?|managers?|signator(y|ies)|who (runs?|manages?)|run by|managed by)\b/i,
  lien: /\b(liens?|mortgag\w*|judge?ments?|encumb\w*|debts?|debtors?|loans?|creditors?|lenders?|secured|foreclos\w*|exposure|owe[sd]?|unpaid|recorded against|title|free and clear|claims? (on|against))\b/i,
  zoning: /\b(zon(e|ed|ing)|rezon\w*|districts?|classif\w*|ordinances?|permitted uses?|nonconforming)\b/i,
  permission: /\b(permit(s|ted|ting)?|permissions?|allow(s|ed|ing|able)?|prohibit(s|ed)?|forbidden|banned|by right|legal(ly)?|(can|could|may|might) (?!you\b|i (see|get|know)\b)(we|i|it|they|the|a|an|this|that|parcels?|pe-?\d+)\b|used? (as|for)|suitable)\b|\bwhat (can|could|may|might) (?!you\b|we\b|i\b|(go|be) wrong|happen)/i,
  development: /\b(re)?(develop\w*|build|building (a|an|new)|built|convert\w*|conversion|construct(ion|ed)?|renovat\w*|demoli\w*|excavat\w*|occup(y|ied|ancy))\b/i,
  property: /\b(how (big|large|small)|(larg|bigg|small)(er|est) (lot|building|parcel|property|site|land|floor|footprint)|size|square (feet|foot|footage)|sq\.? ?ft|acres?|acreage|(lot|building|floor|site|land) (area|size)|footprint|(existing|current|present) uses?|used for (now|today|at present|currently)|(currently|now|today|presently) used|in use (now|today)|what (is|are) [^?.]{1,40} used for|vacant|address)\b/i,
  condition: /\b(environment\w*|mitigat\w*|inspect\w*|asbestos|contamina\w*|pollut\w*|soils?|groundwater|vapou?rs?|trichloroethylene|tce|tanks?|remediat\w*|clean-?ups?|hazard\w*|sampl(e|es|ed|ing)|probes?|roofs?|slab|structural|defects?|repairs?|findings?|condition of|physical condition|building condition|caps?|radon|lead paint|mold|survey\w*|barrier|venting)\b/i,
  document: /\b(documents?|reports?|disclos\w*|states?|stated|statements?|claims? (that|about|in)|claimed|according to|covenants?|restrict\w*|easements?|says?|said|accurate|accuracy|truthful|contradict\w*|conflict\w*|disagree\w*|discrepanc\w*|match(es)? the registry)\b/i,
  issuer: /\b(who (\w+ )?(inspected|surveyed|tested|sampled|assessed|issued|wrote|prepared|did|carried out|conducted|performed)|(inspected|surveyed|issued|prepared|written|sampled|tested) by|inspectors?|issuers?|authors?|consultants?|which (firm|consultant|surveyor|office)|when was [^?.]{1,40}(inspected|surveyed|issued|sampled)|(last|latest|most recent) (inspection|survey|report|disclosure|assessment)|date of the (\w+ )?(inspection|survey|report|disclosure))\b/i,
};

const overview = /\b(tell me about|(up|wrong|the (deal|story)) with|status of|summar\w*|overview|everything|anything|worr(y|ied|ies|ying)|concern\w*|red flags?|risks?|risky|issues?|problems?|diligence|due dil\w*|should (we|i) know|know about|good buy|safe to buy|(should|would|could) (we|i) (buy|invest|purchase)|deal ?breakers?|before (we|i) (buy|close|sign|purchase)|obstacles?|happened|changed|(bid|offer) on|make an offer|closing|walk away|(need|have) to (do|check|know)|(can.?t|cannot) (we|i) do)\b/i;

/** Subjects no property record or document here is about. */
const offTopic = /\b(weather|forecast|temperature|rain(?:ing)?|snow(?:ing)?|sports?|football|recipes?|jokes?|poems?|stock market|stocks?|bitcoin|crypto\w*|horoscope|lottery|news|movies?|songs?)\b/i;

/** "And Parcel C?" names a parcel and asks nothing else, so it gets an overview. */
const nothingAsked = /^(?:\W|\b(?:and|parcels?|lot|site|property|what|how|about|or|for|so|then|now|ok|the|same|please)\b)*$/i;

/** Common diligence subjects that no registry here records. */
const notRecordedWords = new RegExp(`\\b(?:${[
  "(?:asking |sale |purchase |market )?price[sd]?", "(?:market |appraised |assessed |fair )?value", "valuation", "valued", "apprais(?:al|als|ed)", "worth",
  "rents?", "rental income", "leases?", "leased", "tenan(?:t|ts|cy|cies)", "vacancy rate", "occupancy rate", "cap rate", "net operating income", "noi", "income", "revenue",
  "flood(?:s|ing|ed|plain)?(?: zones?)?", "earthquakes?", "seismic", "insurance", "insured", "property tax(?:es)?", "utilit(?:y|ies)", "parking spaces?",
  "easements?", "crime", "traffic", "year built", "(?:building|maximum) height", "how (?:tall|old)", "stor(?:y|ies|eys)", "setbacks?", "floor area ratio",
  "litigation", "lawsuits?", "credit (?:score|rating)s?", "bankruptc(?:y|ies)",
].join("|")})\\b`, "gi");

const useWords: Record<Use, RegExp> = {
  mixed_use: /\bmixed[- ]?uses?\b/i,
  multifamily_residential: /\b(multi-?\s?family|apartments?|condos?|condominiums?|housing|residential|residences?|dwellings?|flats|homes)\b/i,
  retail: /\b(retail|shops?|stores?|shopping)\b/i,
  office: /\b(?<!planning )offices?\b/i,
  light_industrial: /\blight[- ]industr\w*/i,
};
/** Homes over shops are mixed use by the ordinance's definition, and neither use's own rule applies. */
const home = "(?:apartments?|condos?|condominiums?|housing|residential|residences?|dwellings?|flats|homes)";
const business = "(?:retail|shops?|stores?|offices?|commercial)";
const homesOverShops = new RegExp([
  `\\b${home}\\b[^?.,;]{0,30}\\b(?:above|over|on top of)\\b[^?.,;]{0,30}\\b${business}\\b`,
  `\\b${business}\\b[^?.,;]{0,30}\\b(?:below|beneath|under|underneath)\\b[^?.,;]{0,30}\\b${home}\\b`,
  `\\b${business}\\b[^?.,;]{0,20}\\bwith\\b[^?.,;]{0,20}\\b${home}\\b[^?.,;]{0,10}\\b(?:above|upstairs|on top)\\b`,
].join("|"), "i");
/** Puts `by` in place of the words that name a use. */
export const maskUse = (text: string, use: Use, by: string) =>
  text.replace(use === "mixed_use" && homesOverShops.test(text) ? homesOverShops : new RegExp(useWords[use].source, "gi"), by);
export const namesUse = (text: string) => Object.values(useWords).some((words) => words.test(text));

const unsupportedUseWords =
  /\b(single[- ]family|hotels?|motels?|hospitals?|clinics?|schools?|restaurants?|bars?|churches|church|gas stations?|self[- ]storage|cold storage|warehous\w*|data cent(?:er|re)s?|laborator(?:y|ies)|heavy industr\w*|manufacturing|factory|factories|parking (?:lot|garage|structure)s?|casinos?|farm(?:s|ing)?|student housing|senior living|nursing homes?)\b/gi;

/** Asks what a property is used for, not what it may be used for. */
const presentUse = /\bwhat (is|are|'s) [^?.]{1,40} used (for|as)\b|\b(currently|now|today|presently) used (for|as)\b/i;

/** Asks for several parcels on purpose, so every parcel is looked up. */
const wholeGraph = new RegExp([
  /\b(which|what|how many|any|all|every|other|list|compare|across|most|these|our) (of )?(other |the |our |these )*(parcels|properties|sites|buildings)\b/,
  /\b(which|what|any|every|each|another) (other )?(parcel|property)\b(?! ([a-z]|number|tax\w*|conditions?|inspections?|reports?|history|lines?|owners?)\b)/,
  /\bportfolio\b/,
  /\b(parcel|property|site)s? (with|whose|where)\b/,
].map((pattern) => pattern.source).join("|"), "i");
export const asksAboutSeveralParcels = (question: string) => wholeGraph.test(question);

/** Asks for a list without saying of what parcel. Enough only if nothing else points at one parcel. */
const openList = /\b(which|what|any|all|every|how many|list|show)\b[^?.]{0,30}\b(compan(y|ies)|owners|liens|mortgages|judgments|reports|inspections|documents|disclosures|districts|lenders|creditors)\b/i;
/** Points at one parcel that the question does not name. */
const unnamedParcel = /\b(the|this|that|its|said|our) (subject |current |present )?(parcel|property|site|building|owner|land|lot|place|address)\b(?! (registry|ownership))|\bit\b/i;

const ownershipPeriodWords = /\b(while|when|during)\b[^?.]{0,40}\b(own(ed|s|ership)|held|holding)\b/i;
const historicalWords = /\b(histor\w*|previous\w*|former\w*|formerly|earlier|prior|past|used to|before|rezon\w*|over time|originally|chang(e|ed|es)|was|were|had)\b/i;

const namedTopics = (topics: Topic[]) => topics.map((t) => ({
  ownership: "ownership", control: "company control", officer: "company officers", lien: "liens", zoning: "zoning", permission: "what is permitted",
  development: "building work", property: "the size or use of a property", condition: "site condition", document: "what a document says", issuer: "who issued a document",
})[t]).join(", ");

function chooseRoute(topics: Set<Topic>, hasUse: boolean, wantsEverything: boolean): { route: Route; reason: string } {
  const graphTopics = (["ownership", "control", "officer", "lien", "zoning", "property"] as const).filter((t) => topics.has(t));
  const asksPermission = topics.has("permission") || topics.has("development") || hasUse;
  if (topics.has("condition")) {
    const registrySide = [...graphTopics, ...(asksPermission && (topics.has("permission") || hasUse) ? ["permission" as const] : [])];
    return registrySide.length > 0
      ? { route: "both", reason: `Asks about site condition together with ${namedTopics(registrySide)}, so it needs registry records and document text.` }
      : { route: "text", reason: "Asks what inspections found, which only the documents record." };
  }
  if (topics.has("document")) {
    return { route: "both", reason: "Asks about what a document says, so the text is checked against the registries." };
  }
  if (topics.has("development")) {
    return { route: "both", reason: "Asks about building or changing a site, which depends on zoning rules and on conditions stated in documents." };
  }
  if (asksPermission && !topics.has("zoning")) {
    return { route: "both", reason: "Asks whether a use is allowed. Zoning rules are in the registry, and other restrictions may be in documents." };
  }
  if (graphTopics.length > 0) {
    return { route: "graph", reason: `Asks about ${namedTopics(graphTopics)}, which the registries record.` };
  }
  if (topics.has("issuer")) return { route: "text", reason: "Asks who issued a document or when, which the documents state." };
  return wantsEverything
    ? { route: "both", reason: "Asks in general terms, so registry records and documents are both searched." }
    : { route: "text", reason: "Asks about something no registry here records, so only the documents are searched." };
}

function findClarification(question: string, topics: Set<Topic>, hasUse: boolean, entities: FoundEntities, route: Route): string | null {
  const examples = "for example Parcel A, PE-1001 or a street address";
  if (entities.parcels.length > 0 || entities.companies.length > 0) return null;
  if (wholeGraph.test(question)) return null;
  if (topics.size === 0 && !hasUse && entities.officers.length === 0) return `What would you like to know, and about which parcel? Name it, ${examples}.`;
  if (unnamedParcel.test(question)) return `Which parcel do you mean? Name it, ${examples}.`;
  if (openList.test(question) || route === "text") return null;
  return `The answer depends on the parcel. Which one do you mean? Name it, ${examples}.`;
}

/** Questions about a district's rules or a lien by name need no parcel. */
function narrowScope(question: string, topics: Set<Topic>, entities: FoundEntities): { scope: "rules" | "liens"; route: Route; reason: string } | null {
  if (entities.parcels.length > 0 || entities.companies.length > 0 || wholeGraph.test(question)) return null;
  if (topics.has("condition") || topics.has("document")) return null;
  if (entities.lienReferences.length > 0) {
    return { scope: "liens", route: "graph", reason: `Asks about a lien by its ID or holder (${entities.lienReferences.join(", ")}), which the lien registry records.` };
  }
  const asksOtherRecords = topics.has("ownership") || topics.has("control") || topics.has("lien");
  if (entities.districts.length > 0 && !asksOtherRecords) {
    return { scope: "rules", route: "graph", reason: `Asks what the ${entities.districts.join(" and ")} rules allow, not about one parcel.` };
  }
  return null;
}

/** Decides by fixed rules where to look. When the rules do not settle it, both sources are searched. */
export function routeQuestion(question: string, entities: FoundEntities): RoutePlan {
  const notRecorded = [...new Set([...question.matchAll(notRecordedWords)].map((m) => m[0].toLowerCase()))];
  // "Flood zone" is not about zoning.
  const known = question.replace(notRecordedWords, " ");
  const topics = new Set((Object.keys(topicWords) as Topic[]).filter((topic) =>
    topicWords[topic].test(topic === "permission" ? known.replace(presentUse, " ") : known)));
  if (presentUse.test(known)) topics.add("property");
  if (entities.districts.length > 0 || entities.unknownDistricts.length > 0) topics.add("zoning");
  if (entities.officers.length > 0) topics.add("officer");
  // A holder such as the City can also be named for something else, so it adds the topic only when nothing else is asked.
  if (entities.lienReferences.length > 0 && topics.size === 0) topics.add("lien");
  const unsupportedUses = [...new Set([...question.matchAll(unsupportedUseWords)].map((m) => m[0].toLowerCase()))];
  // "Single-family homes" must not be answered with the multifamily rule.
  const supportedText = question.replace(unsupportedUseWords, " ");
  const uses = homesOverShops.test(supportedText) ? ["mixed_use" as const] : (Object.keys(useWords) as Use[]).filter((use) => useWords[use].test(supportedText));
  const namesUse = uses.length > 0 || (unsupportedUses.length > 0 && (topics.has("permission") || topics.has("development")));

  if (offTopic.test(question) && topics.size === 0 && !namesUse) {
    return {
      route: "none", reason: "The question is not about anything the records or documents cover.", topics, wantsEverything: false, notRecorded: [], uses, unsupportedUses,
      scope: "named", historical: false, duringOwnership: false,
      clarification: "This can only answer from the property records and documents: who owns a property, what is owed on it, its zoning, its inspections and what its documents say.",
    };
  }
  if (entities.unknownParcels.length > 0) {
    return {
      route: "none", reason: "The question names a parcel that is not in the registry.", topics, wantsEverything: false, notRecorded: [], uses, unsupportedUses,
      scope: "named", historical: false, duringOwnership: false, clarification: null,
    };
  }
  // "What does the disclosure say?" and "is it right?" need the records to compare with.
  // A company named with words not known here, as in "who signs for X", gets all its records rather than none.
  const asksBroadly = overview.test(question) || nothingAsked.test(entities.withoutParcels) || (entities.companies.length > 0 && notRecorded.length === 0);
  const wantsEverything = !namesUse && (topics.size === 0 ? asksBroadly : [...topics].every((t) => t === "document"));
  const narrow = narrowScope(question, topics, entities);
  const duringOwnership = entities.parcels.length > 0 && entities.companies.length > 0 && ownershipPeriodWords.test(question)
    && !topics.has("condition") && !topics.has("document");
  const { route, reason } = narrow ?? (duringOwnership
    ? { route: "graph" as const, reason: "Asks about the time a company owned the parcel, which the registries record." }
    : chooseRoute(topics, namesUse, wantsEverything));
  const clarification = narrow ? null : findClarification(question, topics, namesUse, entities, route);
  const hasSubject = entities.parcels.length > 0 || entities.companies.length > 0;
  return {
    route: clarification ? "none" : route,
    reason: clarification ? "The question does not say which parcel it is about." : reason,
    topics, wantsEverything, notRecorded, uses, unsupportedUses,
    scope: narrow?.scope ?? (wholeGraph.test(question) || !hasSubject ? "all" : "named"),
    historical: duringOwnership || historicalWords.test(question), duringOwnership, clarification,
  };
}
