import type { SourceDocument } from "../core/documents.ts";
import type { GraphView, PropertyDetail, PropertyListRequest, PropertyPage, QueryResponse, StatusResponse } from "../server/contract.ts";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new Error("The server could not be reached. Check your connection and try again.");
  }
  const body = await response.json().catch(() => null) as T | { error?: string } | null;
  if (response.ok && body !== null) return body as T;
  const message = body && typeof body === "object" && "error" in body ? body.error : null;
  throw new Error(message ?? "The server sent a reply that could not be read. Please try again.");
}

export interface AskedQuestion {
  question: string;
  /** Empty for the date of the records. */
  asOf: string;
  /** The property on screen, for a question that names none. */
  parcelId: string;
}

export const askQuestion = ({ question, asOf, parcelId }: AskedQuestion, signal: AbortSignal) =>
  request<QueryResponse>("/api/query", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, parcelId, ...(asOf && { asOf }) }),
  });

export const loadStatus = () => request<StatusResponse>("/api/status");
/** Every record connected to one property. */
export const loadConnected = (parcelId: string) => request<GraphView>(`/api/graph?parcel=${encodeURIComponent(parcelId)}`);
export const loadProperty = (parcelId: string) => request<PropertyDetail>(`/api/properties/${encodeURIComponent(parcelId)}`);

export type ListFilter = Omit<PropertyListRequest, "size">;
/** The address of one page of the list. It also identifies that page. */
export function listPath({ text, kind, level, sort, page }: ListFilter): string {
  const query = new URLSearchParams({ sort, page: String(page), ...(text.trim() && { text: text.trim() }), ...(kind && { kind }), ...(level !== null && { level: String(level) }) });
  return `/api/properties?${query.toString()}`;
}
export const loadList = (path: string) => request<PropertyPage>(path);
export const loadDocument = (docId: string) => request<SourceDocument>(`/api/documents/${encodeURIComponent(docId)}`);
export const pdfLink = (docId: string, page: number) => `/api/documents/${encodeURIComponent(docId)}/pdf#page=${page}`;
