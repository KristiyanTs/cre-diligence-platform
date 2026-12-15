import type { Use } from "./registry.ts";

// Shapes shared by PDF ingestion, the graph and search.

export interface DocumentPage { page: number; text: string }

export interface SourceDocument {
  docId: string;
  title: string;
  issuer: string;
  issuedOn: string;
  /** Null for documents that cover no single parcel, such as an ordinance extract. */
  parcelId: string | null;
  pages: DocumentPage[];
  /** Only the text was supplied, so there is no PDF to open. */
  textOnly?: boolean;
}

/** A passage that search can return and an answer can cite. Never crosses a page. */
export interface Chunk {
  id: string;
  docId: string;
  parcelId: string | null;
  page: number;
  /** Position of `text` within the page text, for highlighting. */
  start: number;
  end: number;
  heading: string;
  text: string;
}

export type UnreadTopic = "restriction" | "zoning" | "lien" | "work";

/** Something a document says about a parcel. Kept apart from registry facts, never merged into them. */
export type DocumentClaim = {
  id: string;
  docId: string;
  page: number;
  parcelId: string;
  /** Exact text on that page. Claims whose quote is not on the page are rejected. */
  quote: string;
  method: "rule" | "llm";
} & (
  | { kind: "zoning"; district: string }
  | { kind: "finding"; summary: string }
  | { kind: "mitigation"; summary: string; status: "outstanding" | "completed" | "unknown" }
  | { kind: "covenant"; instrumentRef: string; prohibitedUses: Use[] }
  | { kind: "owner_statement"; summary: string }
  /** On a subject that matters, in words the app could not interpret. A person or the model has to read it. */
  | { kind: "unread"; topic: UnreadTopic }
);
