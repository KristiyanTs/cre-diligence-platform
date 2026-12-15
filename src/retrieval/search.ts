import MiniSearch from "minisearch";
import type { Chunk, SourceDocument } from "../core/documents.ts";
import type { DocumentSource } from "../core/registry.ts";
import { squash } from "../core/text.ts";
import { quotesInstruction } from "../ingest/instructions.ts";
import type { Passage, StatusResponse } from "../server/contract.ts";
import type { Embedder } from "./embedder.ts";
import { embedChunks, embeddingText, textHash, type VectorCache } from "./vector-cache.ts";
import { createMemoryVectorStore, type VectorStore } from "./vector-store.ts";

export interface SearchOptions {
  /** Only these parcels, plus documents tied to no parcel. Null searches everything. */
  parcelIds: string[] | null;
  limit: number;
}
export interface SearchResult { passages: Passage[]; warnings: string[] }

export interface SearchIndex {
  /** How the documents are searched now. Changes when the embedding model fails or recovers. */
  readonly mode: StatusResponse["search"];
  /** Problems found while building the index. Repeated with every search. */
  warnings: string[];
  search(query: string, options: SearchOptions): Promise<SearchResult>;
  /** The passage a document statement was taken from. Null when the quote is in no searchable passage. */
  passageWith(source: DocumentSource): Passage | null;
  /** The first passages of one document, in reading order. */
  passagesOf(docId: string, limit: number): Passage[];
}

/** How many results each method passes on. Larger than any limit, so fusion has something to compare. */
const CANDIDATES = 20;
/** Usual constant for reciprocal rank fusion: high ranks count most, but no single list decides alone. */
const RRF_K = 60;

/** Adds 1 / (60 + rank) from every list. Uses ranks only, since keyword and vector scores do not compare. */
export function fuseRankings(rankings: string[][]): string[] {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    ranking.forEach((id, index) => scores.set(id, (scores.get(id) ?? 0) + 1 / (RRF_K + index + 1)));
  }
  return [...scores].sort(([idA, a], [idB, b]) => b - a || idA.localeCompare(idB)).map(([id]) => id);
}

const stopWords = new Set(("a an and any are as at be been by can could did do does for from had has have how i in is it its " +
  "of on or our should that the their there this to was we were what when where which who why will with would about know " +
  "need parcel s").split(" "));

function createKeywordIndex(chunks: Chunk[], documents: Map<string, SourceDocument>): MiniSearch {
  const index = new MiniSearch({
    fields: ["heading", "text", "title"],
    processTerm: (term) => (stopWords.has(term.toLowerCase()) ? null : term.toLowerCase()),
    searchOptions: { prefix: (term) => term.length > 4, fuzzy: (term) => (term.length > 5 ? 0.2 : false) },
  });
  index.addAll(chunks.map((c) => ({ id: c.id, heading: c.heading, text: c.text, title: documents.get(c.docId)!.title })));
  return index;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function createVectorIndex(chunks: Chunk[], embedder: Embedder, cache: VectorCache | null): Promise<VectorStore> {
  const { vectors } = await embedChunks(chunks, embedder, cache);
  const store = createMemoryVectorStore();
  for (const chunk of chunks) store.add(chunk.id, vectors[textHash(embeddingText(chunk))]!);
  return store;
}

export interface SearchIndexInput {
  documents: SourceDocument[];
  chunks: Chunk[];
  /** Null switches vector search off. */
  embedder: Embedder | null;
  cache: VectorCache | null;
}

/** Finds passages by document, without a search. */
export function createPassageReader(documents: SourceDocument[], chunks: Chunk[]) {
  const byDocument = new Map(documents.map((d) => [d.docId, d]));
  const toPassage = (chunk: Chunk, matchedBy: Passage["matchedBy"]): Passage => {
    const { title, issuer, issuedOn } = byDocument.get(chunk.docId)!;
    return { ...chunk, documentTitle: title, issuer, issuedOn, matchedBy, suspicious: quotesInstruction(chunk.text, chunk.text) };
  };
  return {
    toPassage,
    passageWith({ docId, page, quote }: DocumentSource): Passage | null {
      const chunk = chunks.find((c) => c.docId === docId && c.page === page && squash(c.text).includes(squash(quote)));
      return chunk ? toPassage(chunk, ["graph"]) : null;
    },
    passagesOf: (docId: string, limit: number): Passage[] => chunks.filter((c) => c.docId === docId).slice(0, limit).map((c) => toPassage(c, ["graph"])),
  };
}

export async function createSearchIndex({ documents, chunks, embedder, cache }: SearchIndexInput): Promise<SearchIndex> {
  const byDocument = new Map(documents.map((d) => [d.docId, d]));
  const usable = chunks.filter((c) => byDocument.has(c.docId));
  const byId = new Map(usable.map((c) => [c.id, c]));
  const warnings: string[] = [];
  if (byId.size !== usable.length) throw new Error("Two chunks have the same ID");
  if (usable.length < chunks.length) {
    warnings.push(`${chunks.length - usable.length} passages belong to a document that is not loaded and cannot be searched.`);
  }

  const keywords = createKeywordIndex(usable, byDocument);
  let vectors: VectorStore | null = null;
  if (!embedder) {
    warnings.push("Vector search is switched off. Documents were searched by keyword only, so passages worded differently may be missed.");
  } else {
    try {
      vectors = await createVectorIndex(usable, embedder, cache);
    } catch (error) {
      warnings.push(`Vector search could not start (${reason(error)}). Documents were searched by keyword only, so passages worded differently may be missed.`);
    }
  }

  let embedderWorks = vectors !== null;
  async function embedQuestion(question: string, model: Embedder): Promise<number[]> {
    // The example questions are in the file too, so their saved answers also work where the model cannot be loaded.
    const saved = cache?.model === model.model ? cache.vectors[textHash(question)] : undefined;
    if (saved) return saved;
    try {
      const [vector] = await model.embed([question]);
      if (!vector) throw new Error("the embedder returned nothing");
      embedderWorks = true;
      return vector;
    } catch (error) {
      embedderWorks = false;
      throw error;
    }
  }
  // The passage vectors can come from the cache, which says nothing about the model. This loads it before the
  // first question needs it (on a new install it starts the download). Nothing waits for it, and a failure changes `mode`.
  if (vectors && embedder) embedQuestion("warm up", embedder).catch(() => {});

  const { toPassage, passageWith, passagesOf } = createPassageReader(documents, usable);

  return {
    get mode() { return embedderWorks ? "hybrid" : "keyword_only"; },
    warnings,
    async search(query, { parcelIds, limit }) {
      const searchWarnings = [...warnings];
      const accept = (id: string) => {
        const parcelId = byId.get(id)!.parcelId;
        return parcelIds === null || parcelId === null || parcelIds.includes(parcelId);
      };
      const keywordIds = keywords.search(query, { filter: (hit) => accept(String(hit.id)) }).slice(0, CANDIDATES).map((hit) => String(hit.id));
      let vectorIds: string[] = [];
      if (vectors && embedder) {
        try {
          vectorIds = vectors.search(await embedQuestion(query, embedder), CANDIDATES, accept).map((hit) => hit.id);
        } catch (error) {
          searchWarnings.push(`Vector search failed for this question (${reason(error)}). Documents were searched by keyword only, so passages worded differently may be missed.`);
        }
      }
      const passages = fuseRankings([keywordIds, vectorIds]).slice(0, limit).map((id) => toPassage(byId.get(id)!,
        [...(vectorIds.includes(id) ? ["vector" as const] : []), ...(keywordIds.includes(id) ? ["keyword" as const] : [])]));
      return { passages, warnings: searchWarnings };
    },
    passageWith,
    passagesOf,
  };
}
