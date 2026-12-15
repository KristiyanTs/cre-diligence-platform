import type { SourceDocument } from "../core/documents.ts";
import { chunkDocuments } from "../ingest/chunk-documents.ts";
import { createPassageReader, createSearchIndex, type SearchIndex, type SearchIndexInput } from "./search.ts";

/** Property indexes kept in memory. The one asked about longest ago makes room. */
const MAX_INDEXES = 50;

/**
 * Adds thousands of property documents to a search index without reading them all at the start. A property's documents
 * are indexed when a question is first about it, together with the main ones. A question about no such property
 * searches the main index alone, so its results do not depend on how many properties there are.
 */
export function withPortfolio(main: SearchIndex, input: SearchIndexInput, added: SourceDocument[]): SearchIndex {
  const byParcel = Map.groupBy(added, (d) => d.parcelId);
  const byId = new Map(added.map((d) => [d.docId, d]));
  const indexes = new Map<string, Promise<SearchIndex>>();

  function indexFor(parcelIds: string[]): Promise<SearchIndex> {
    const key = parcelIds.toSorted().join();
    const documents = parcelIds.flatMap((id) => byParcel.get(id)!);
    const index = indexes.get(key) ?? createSearchIndex({ ...input, documents: [...input.documents, ...documents], chunks: [...input.chunks, ...chunkDocuments(documents)] });
    indexes.delete(key);
    indexes.set(key, index);
    // One built without the embedding model is not kept, so the next question tries again.
    const forget = () => { if (indexes.get(key) === index) indexes.delete(key); };
    index.then((built) => { if (input.embedder && built.mode === "keyword_only") forget(); }, forget);
    if (indexes.size > MAX_INDEXES) indexes.delete(indexes.keys().next().value!);
    return index;
  }
  const readerOf = (docId: string) => {
    const document = byId.get(docId);
    return document ? createPassageReader([document], chunkDocuments([document])) : main;
  };
  return {
    get mode() { return main.mode; },
    warnings: main.warnings,
    async search(query, options) {
      const own = (options.parcelIds ?? []).filter((id) => byParcel.has(id));
      return (own.length > 0 ? await indexFor(own) : main).search(query, options);
    },
    passageWith: (source) => readerOf(source.docId).passageWith(source),
    passagesOf: (docId, limit) => readerOf(docId).passagesOf(docId, limit),
  };
}
