// Writes the vector of every chunk and every development question to data/chunk-vectors.json, so the app starts without
// embedding them and the saved answers do not need the embedding model.
// Run again after the documents or the chunking change: node scripts/embed-chunks.ts
import { join } from "node:path";
import answerKey from "../data/answer-key.json" with { type: "json" };
import { chunkDocuments } from "../src/ingest/chunk-documents.ts";
import { loadDocuments } from "../src/ingest/load-documents.ts";
import { createLocalEmbedder } from "../src/retrieval/embedder.ts";
import { embeddingText, embedTexts, readVectorCache, writeVectorCache } from "../src/retrieval/vector-cache.ts";

const dataDir = join(import.meta.dirname, "..", "data");
const path = process.argv[2] ?? join(dataDir, "chunk-vectors.json");
const { documents, issues } = await loadDocuments(join(dataDir, "documents"));
if (issues.length > 0) throw new Error(issues.map((i) => i.message).join("\n"));
const chunks = chunkDocuments(documents);
const questions = answerKey.questions.filter((q) => q.split === "dev").map((q) => q.question);
const embedder = createLocalEmbedder();
const known = readVectorCache(path);
const cache = await embedTexts(chunks.map(embeddingText), embedder, known);
// One at a time, as the app does. The model rounds differently in a batch, enough to reorder the passages.
for (const question of questions) Object.assign(cache.vectors, (await embedTexts([question], embedder, known)).vectors);
writeVectorCache(path, cache);
console.log(`${Object.keys(cache.vectors).length} vectors for ${chunks.length} chunks and ${questions.length} questions written to ${path} (${cache.model})`);
