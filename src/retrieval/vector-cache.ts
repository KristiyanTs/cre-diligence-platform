import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { Chunk } from "../core/documents.ts";
import type { Embedder } from "./embedder.ts";

// Chunk vectors are committed, so a fresh checkout does not embed every chunk before its first answer.

/** Vectors by hash of the embedded text. Changed text has a new hash, so a stale vector is never used. */
export interface VectorCache { model: string; vectors: Record<string, number[]> }

const fileSchema = z.object({ model: z.string(), vectors: z.record(z.string(), z.string()) });

export const embeddingText = (chunk: Chunk) => `${chunk.heading}\n${chunk.text}`.trim();
export const textHash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 32);

const encode = (vector: number[]) => Buffer.from(Float32Array.from(vector).buffer).toString("base64");
const decode = (text: string) => {
  const bytes = Uint8Array.from(Buffer.from(text, "base64"));
  return Array.from(new Float32Array(bytes.buffer));
};

/** Null when the file does not exist. A damaged file throws, because ignoring it would hide the damage. */
export function readVectorCache(path: string): VectorCache | null {
  if (!existsSync(path)) return null;
  const { model, vectors } = fileSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  return { model, vectors: Object.fromEntries(Object.entries(vectors).map(([hash, text]) => [hash, decode(text)])) };
}

export function writeVectorCache(path: string, cache: VectorCache): void {
  const vectors = Object.fromEntries(Object.entries(cache.vectors).sort(([a], [b]) => a.localeCompare(b)).map(([hash, v]) => [hash, encode(v)]));
  writeFileSync(path, `${JSON.stringify({ model: cache.model, vectors }, null, 1)}\n`);
}

export const embedChunks = (chunks: Chunk[], embedder: Embedder, cache: VectorCache | null) => embedTexts(chunks.map(embeddingText), embedder, cache);

/** Vectors for exactly these texts. Only those missing from the cache are embedded. */
export async function embedTexts(list: string[], embedder: Embedder, cache: VectorCache | null): Promise<VectorCache> {
  const known = cache?.model === embedder.model ? cache.vectors : {};
  const texts = new Map(list.map((text) => [textHash(text), text]));
  const missing = [...texts].filter(([hash]) => !known[hash]);
  const embedded = missing.length > 0 ? await embedder.embed(missing.map(([, text]) => text)) : [];
  if (embedded.length !== missing.length) throw new Error(`Embedder returned ${embedded.length} vectors for ${missing.length} texts`);
  const added = new Map(missing.map(([hash], i) => [hash, embedded[i]!]));
  return {
    model: embedder.model,
    vectors: Object.fromEntries([...texts.keys()].map((hash) => [hash, known[hash] ?? added.get(hash)!])),
  };
}
