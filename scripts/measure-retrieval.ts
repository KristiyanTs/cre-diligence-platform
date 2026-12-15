// Measures recall on the development questions: node scripts/measure-retrieval.ts [passages, 8 if left out]
// Recall is the share of expected quotes found within that many passages.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildGraph } from "../src/core/graph.ts";
import { chunkDocuments } from "../src/ingest/chunk-documents.ts";
import { loadDocuments } from "../src/ingest/load-documents.ts";
import { readRegistryFiles } from "../src/core/load-registries.ts";
import { parseRegistries } from "../src/core/registry.ts";
import { squash } from "../src/core/text.ts";
import { createLocalEmbedder, type Embedder } from "../src/retrieval/embedder.ts";
import { findEntities } from "../src/retrieval/entities.ts";
import { createSearchIndex, type SearchIndex } from "../src/retrieval/search.ts";
import { embedChunks, embeddingText, textHash } from "../src/retrieval/vector-cache.ts";
import { createMemoryVectorStore } from "../src/retrieval/vector-store.ts";

const dataDir = join(import.meta.dirname, "..", "data");
/** As many passages as the app shows for one parcel. */
const LIMIT = Number(process.argv[2] ?? 8);
interface Question { id: string; split: string; question: string; passages: { docId: string; page: number; quote: string }[] }

const key = JSON.parse(readFileSync(join(dataDir, "answer-key.json"), "utf8")) as { questions: Question[] };
const questions = key.questions.filter((q) => q.split === "dev" && q.passages.length > 0);
const built = buildGraph(parseRegistries(readRegistryFiles(join(dataDir, "registries"))));
const { documents } = await loadDocuments(join(dataDir, "documents"));
const chunks = chunkDocuments(documents);
const embedder: Embedder = createLocalEmbedder();

const { vectors } = await embedChunks(chunks, embedder, null);
const store = createMemoryVectorStore();
for (const chunk of chunks) store.add(chunk.id, vectors[textHash(embeddingText(chunk))]!);
const keyword = await createSearchIndex({ documents, chunks, embedder: null, cache: null });
const hybrid = await createSearchIndex({ documents, chunks, embedder, cache: { model: embedder.model, vectors } });
if (hybrid.mode !== "hybrid") throw new Error(hybrid.warnings.join(" "));

type Search = (question: string, parcelIds: string[] | null) => Promise<string[]>;
const withIndex = (index: SearchIndex): Search => async (question, parcelIds) => {
  const { passages, warnings } = await index.search(question, { parcelIds, limit: LIMIT });
  if (index.mode === "hybrid" && warnings.length > 0) throw new Error(warnings.join(" "));
  return passages.map((p) => p.id);
};
const vectorOnly: Search = async (question, parcelIds) => {
  const [vector] = await embedder.embed([question]);
  const parcelOf = new Map(chunks.map((c) => [c.id, c.parcelId]));
  return store.search(vector!, LIMIT, (id) => parcelIds === null || parcelOf.get(id) === null || parcelIds.includes(parcelOf.get(id)!)).map((h) => h.id);
};

const byId = new Map(chunks.map((c) => [c.id, c]));
const isFound = (ids: string[], expected: Question["passages"][number]) => ids.map((id) => byId.get(id)!)
  .some((c) => c.docId === expected.docId && c.page === expected.page && squash(c.text).includes(expected.quote));

const total = questions.reduce((sum, q) => sum + q.passages.length, 0);
console.log(`${documents.length} documents, ${chunks.length} chunks, ${questions.length} questions, ${total} expected quotes\n`);
for (const [name, search] of [["keyword", withIndex(keyword)], ["vector", vectorOnly], ["hybrid", withIndex(hybrid)]] as const) {
  for (const filtered of [false, true]) {
    let found = 0;
    const missed: string[] = [];
    for (const q of questions) {
      const ids = await search(q.question, filtered ? findEntities(built, q.question).parcels.map((p) => p.id) : null);
      const hits = q.passages.filter((p) => isFound(ids, p)).length;
      found += hits;
      if (hits < q.passages.length) missed.push(`${q.id} ${hits}/${q.passages.length}`);
    }
    console.log(`${name.padEnd(8)} ${filtered ? "parcel filter" : "no filter    "} ${found}/${total} = ${(found / total * 100).toFixed(0)}%  ${missed.length > 0 ? `missed: ${missed.join(", ")}` : ""}`);
  }
}
