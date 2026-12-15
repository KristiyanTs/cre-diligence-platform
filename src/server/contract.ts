import type { Chunk, SourceDocument, UnreadTopic } from "../core/documents.ts";
import type { DiligenceGraph, EdgeAttributes, NodeAttributes } from "../core/graph.ts";
import type { ControlReport, Evidence, PermissionResult } from "../core/queries.ts";
import type { Issue, Source, Use } from "../core/registry.ts";

// Shapes passed between retrieval, synthesis, the API and the UI.

/** A statement computed from the graph by code. Claims cite it by `id`. */
export interface Fact {
  id: string;
  text: string;
  /** Can decide the answer on its own: a lien, a permission, a covenant, unfinished mitigation. Always shown. */
  key: boolean;
  evidence: Evidence;
  sources: Source[];
}

/** A passage found by search. Claims cite it by `id` and must quote it. */
export interface Passage extends Chunk {
  documentTitle: string;
  issuer: string;
  issuedOn: string;
  /** "graph": a statement in the graph was taken from this passage. */
  matchedBy: ("vector" | "keyword" | "graph")[];
  /** Contains text that reads like an instruction to an AI. Shown with a warning, never as a finding. */
  suspicious: boolean;
}

export interface Conflict {
  topic: string;
  /** False when a registry settles it, e.g. an owner's statement that the lien registry contradicts. */
  unresolved: boolean;
  /** Each side with the fact or passage IDs behind it. Always shown, whatever the model writes. */
  positions: { text: string; citationIds: string[] }[];
}

export type Route = "graph" | "text" | "both" | "none";

export interface EntityMatch { type: "parcel" | "company"; id: string; label: string }

/** Everything the model may use for one question. It can cite nothing else. */
export interface EvidencePack {
  question: string;
  asOf: string;
  route: Route;
  routeReason: string;
  entities: EntityMatch[];
  facts: Fact[];
  passages: Passage[];
  conflicts: Conflict[];
  /** Evidence the question needs and the data lacks, e.g. "No inspection report for Parcel E". */
  missing: string[];
  /** Problems that may make the evidence incomplete: unreadable rows, search running without vectors. */
  warnings: string[];
}

/** Retrieval either finds evidence or stops before any model is called. */
export type RetrievalResult =
  | { kind: "evidence"; pack: EvidencePack; asksUse: AskedUse | null }
  | { kind: "stopped"; status: "not_found" | "needs_clarification" | "insufficient_evidence"; message: string; pack: EvidencePack };

export interface Citation {
  /** A `Fact.id` or `Passage.id` from the evidence pack. */
  id: string;
  /** Required for passages: exact text from the passage. Null for facts. */
  quote: string | null;
}
export interface Claim {
  text: string;
  citations: Citation[];
  /** Answers the question directly. Shown first. */
  main: boolean;
}

export type AnswerMode =
  | { kind: "live"; model: string }
  | { kind: "recorded"; model: string; recordedAt: string }
  /** No model was used: findings are graph facts and passages, listed without synthesis. */
  | { kind: "no_model" };

export type AnswerStatus =
  | "answered" | "conflict" | "insufficient_evidence" | "not_found" | "needs_clarification" | "model_error";

export interface ModelFailure {
  reason: "refusal" | "truncated" | "invalid_output" | "timeout" | "rate_limited" | "auth" | "unavailable"
    /** Recorded mode only: nobody has recorded an answer to this question. Not an error. */
    | "not_recorded";
  message: string;
}

export interface SynthesisResult {
  status: "answered" | "conflict" | "insufficient_evidence" | "model_error";
  mode: AnswerMode;
  summary: string;
  claims: Claim[];
  /** Claims the model made that failed a check. Shown so the analyst can see what was withheld. */
  removedClaims: { text: string; reason: string }[];
  missing: string[];
  error: ModelFailure | null;
}

export interface GraphView {
  nodes: ({ id: string } & NodeAttributes)[];
  edges: ({ id: string; from: string; to: string } & EdgeAttributes)[];
}

export type RiskKind =
  | "lien" | "affiliate_lien" | "possible_lien" | "conflict" | "covenant" | "unfinished_work" | "unread" | "prohibited_use" | "conditional_use" | "missing_document";

/** Something to check about a parcel, found without being asked. */
export interface Risk {
  kind: RiskKind;
  title: string;
  /** The record it is about. An answer that shows this record already covers the risk. */
  subject: string;
  /** The exact statements and their sources. Empty when the risk is that a document is absent. */
  facts: Fact[];
}

export interface ParcelRisks {
  parcel: { id: string; label: string; address: string };
  risks: Risk[];
  /** The records behind the risks. */
  graph: GraphView;
}

export interface QueryResponse extends Omit<SynthesisResult, "status" | "mode"> {
  status: AnswerStatus;
  /** Null when the question was stopped before synthesis. */
  mode: AnswerMode | null;
  pack: EvidencePack;
  graph: GraphView;
  /** Today's risks of the parcels named that the rest of the answer does not show. Found by code, never by a model. */
  alsoOnRecord: ParcelRisks[];
  /** The property on screen, when the question named none and was asked about that one. */
  askedAbout: EntityMatch | null;
  /** Set when the question is whether one use is allowed on one parcel today. Code answers that, not the model. */
  asksUse: AskedUse | null;
}

export interface AskedUse {
  parcelId: string;
  use: Use;
  /** The question also mentions older zoning or other requirements, so only a "no" from today's zoning settles it. */
  hasConditions: boolean;
}

// What the page shows about a property before any question. Read from the graph by code, never by a model.

export interface UseFinding {
  use: Use;
  /** Under the registry's zoning today. */
  permission: PermissionResult;
  /** What documents that name another district would mean for this use. */
  disputes: { docId: string; documentTitle: string; issuer: string; issuedOn: string; district: string; permission: PermissionResult }[];
  /** A recorded covenant bans it, whatever the zoning says. */
  banned: boolean;
  /**
   * Why a "yes" from the zoning is not enough. "restriction": a recorded restriction whose uses the app could not work out.
   * "records": some records could not be read.
   */
  unsure: "restriction" | "records" | null;
  /** How the registry's answer changed, oldest first, up to today. */
  periods: { from: string; to: string | null; district: string; permission: PermissionResult }[];
  facts: Fact[];
}

export interface DebtFinding {
  lienId: string;
  /**
   * "property": secured by it, or against its owner with no other property as security. "former_owner": against a past owner.
   * "group": another property or company of the owner's group. "possible": matched by name only.
   */
  on: "property" | "former_owner" | "group" | "possible";
  lienType: string;
  holder: string;
  debtorName: string;
  amountUsd: number;
  recordedDate: string;
  releasedDate: string | null;
  active: boolean;
  securedBy: { parcelId: string; address: string }[];
  fact: Fact;
}

export interface OwnerFinding {
  companyId: string;
  name: string;
  nameAsRecorded: string;
  since: string;
  companyStatus: string;
  control: Pick<ControlReport, "status"> & { top: { companyId: string; name: string } | null; holdings: { parent: string; child: string; percent: number }[] };
  facts: Fact[];
}

/** Exact words of a document, with the statement they support. */
export interface StatedFinding { quote: string; docId: string; documentTitle: string; issuedOn: string; page: number; fact: Fact }

export interface PropertySummary {
  parcel: { id: string; label: string; address: string; existingUse: string };
  zoning: { district: string; since: string }[];
  uses: UseFinding[];
  debts: DebtFinding[];
  /** Owner's statements about liens that the registry contradicts, with the liens that do. */
  untrueStatements: (StatedFinding & { contradictedBy: Fact[] })[];
  owners: OwnerFinding[];
  work: (StatedFinding & { status: "outstanding" | "completed" | "unknown" })[];
  findings: StatedFinding[];
  covenants: StatedFinding[];
  /** On a subject that matters, in words the app could not interpret. */
  unread: (StatedFinding & { topic: UnreadTopic })[];
  /** What reports say about the building's general condition. */
  conditionNotes: Passage[];
  missing: ("inspection" | "zoning")[];
  /** Subjects for which some records could not be read, so nothing found is not the same as nothing there. */
  incomplete: { uses: boolean; debts: boolean; owners: boolean; work: boolean };
  /** The records behind everything above. */
  graph: GraphView;
}

/** The four questions answered on a property's page. */
export const topics = ["build", "debts", "owner", "work"] as const;
export type Topic = (typeof topics)[number];

export const problemKinds = ["debt", "split", "ban", "work", "inspection", "owner"] as const;
export type ProblemKind = (typeof problemKinds)[number];
/** 2: can stop a purchase. 1: has to be cleared up first. 0: nothing serious found. */
export type ProblemLevel = 0 | 1 | 2;

/** One property on the first screen. */
export interface PropertyRow {
  id: string;
  label: string;
  address: string;
  use: string;
  owner: string | null;
  level: ProblemLevel;
  owed: number;
  /** The most serious first. `kind` is null for one that no filter covers. `topic` is the question whose answer explains it. */
  problems: { kind: ProblemKind | null; text: string; topic: Topic }[];
}

export const listSorts = ["problems", "owed", "address"] as const;
export interface PropertyListRequest { text: string; kind: ProblemKind | null; level: ProblemLevel | null; sort: (typeof listSorts)[number]; page: number; size: number }

export interface PropertyPage {
  /** Over every property, whatever is searched for. `byLevel` is in the order of the levels. */
  totals: { all: number; byLevel: [number, number, number]; byKind: Record<ProblemKind, number> };
  found: number;
  /** From 0. */
  page: number;
  rows: PropertyRow[];
  /** A fixed mix of properties for the street on the first screen. */
  street: PropertyRow[];
}

/** A property that ends up with the same company in control. */
export interface GroupProperty { id: string; address: string; owner: { companyId: string; name: string }; owed: number; debtText: string | null }

/** Everything the page of one property needs. */
export interface PropertyDetail {
  summary: PropertySummary;
  /** Degrees. Null when the registry gives none. */
  location: { latitude: number; longitude: number } | null;
  /** Null when the records do not name one owner, or the owner has no other property. */
  group: { head: { companyId: string; name: string }; properties: GroupProperty[] } | null;
  /** Debts of all properties, to compare this one with. Null when none has any. */
  debts: { count: number; typical: number; most: { id: string; address: string; amount: number } } | null;
}

export interface StatusResponse {
  mode: AnswerMode["kind"];
  model: string | null;
  /** "keyword_only" as soon as the embedding model has failed, until it works again. */
  search: "hybrid" | "keyword_only";
  asOf: string;
  counts: { parcels: number; companies: number; liens: number; documents: number; chunks: number };
  issues: Issue[];
}

/** What the API routes call. Built once per server process. */
export interface Workbench {
  graph: DiligenceGraph;
  documents: Map<string, SourceDocument>;
  status(): StatusResponse;
  /**
   * `asOf` is the date picked on the page. Throws `QueryInputError` when it is after the registry date.
   * `parcelId` is the property on screen, used only when the question names none. `cancelled` stops model calls that are still running.
   */
  ask(question: string, options?: { asOf?: string; parcelId?: string; cancelled?: AbortSignal }): Promise<QueryResponse>;
  /** What to check about every parcel, as of the registry date. */
  risks(): ParcelRisks[];
  /** The first screen: some of the properties, and counts over all of them. */
  list(request: PropertyListRequest): PropertyPage;
  /** What the page shows about one property, as of the registry date. Null when it is not on record. */
  property(parcelId: string): PropertyDetail | null;
  /** Every record connected to a property, for browsing. Null when it is not on record. */
  connected(parcelId: string): GraphView | null;
}
