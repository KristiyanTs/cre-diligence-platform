import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Embedder } from "../src/retrieval/embedder.ts";
import { createSearchIndex, fuseRankings } from "../src/retrieval/search.ts";
import { embedChunks, embeddingText, readVectorCache, textHash, writeVectorCache } from "../src/retrieval/vector-cache.ts";
import { createMemoryVectorStore } from "../src/retrieval/vector-store.ts";
import { chunks, documents, fakeEmbedder } from "./retrieval-fixtures.ts";

const index = (embedder: Embedder | null) => createSearchIndex({ documents, chunks, embedder, cache: null });
const failing: Embedder = { model: "fake", embed: async () => { throw new Error("no network"); } };
const all = { parcelIds: null, limit: 5 };

describe("ranking", () => {
  it("fuses by rank: found by both beats first in one", () => {
    expect(fuseRankings([["a", "b", "c"], ["d", "b"]])).toEqual(["b", "a", "d", "c"]);
    expect(fuseRankings([["a", "b"], []])).toEqual(["a", "b"]);
  });

  it("finds by meaning what shares no word, and says how each passage matched", async () => {
    const question = "Were harmful fumes measured?";
    const hybrid = (await (await index(fakeEmbedder())).search(question, all)).passages;
    expect(hybrid[0]).toMatchObject({ docId: "insp-A-2026", matchedBy: ["vector"], documentTitle: "Property Inspection Report", issuedOn: "2026-08-19" });
    expect((await (await index(null)).search(question, all)).passages).toEqual([]);
  });

  it("puts a passage matched by both methods first", async () => {
    const { passages } = await (await index(fakeEmbedder())).search("steel tank", all);
    expect(passages[0]).toMatchObject({ id: "insp-D:1", matchedBy: ["vector", "keyword"] });
  });
});

describe("parcel filter", () => {
  it("returns only that parcel and documents tied to no parcel", async () => {
    const { passages } = await (await index(fakeEmbedder())).search("steel tank near the planning board", { parcelIds: ["PE-1002"], limit: 20 });
    expect(passages.map((p) => p.id).sort()).toEqual(["insp-B:1", "ordinance:1", "zoning-B:1"]);
  });

  it("filters before cutting to the limit", async () => {
    const { passages } = await (await index(fakeEmbedder())).search("steel tank", { parcelIds: ["PE-1002"], limit: 1 });
    expect(passages).toHaveLength(1);
  });
});

describe("when embedding fails", () => {
  it("keeps keyword search and warns, if the index could not be embedded", async () => {
    const built = await index(failing);
    expect(built.mode).toBe("keyword_only");
    const { passages, warnings } = await built.search("steel tank", all);
    expect(passages[0]).toMatchObject({ id: "insp-D:1", matchedBy: ["keyword"] });
    expect(warnings).toEqual([expect.stringContaining("Vector search could not start (no network)")]);
  });

  it("keeps keyword search and warns, if only the question could not be embedded", async () => {
    const working = fakeEmbedder();
    const { vectors } = await embedChunks(chunks, working, null);
    const built = await createSearchIndex({ documents, chunks, embedder: failing, cache: { model: "fake", vectors } });
    const { passages, warnings } = await built.search("steel tank", all);
    expect(passages[0]?.id).toBe("insp-D:1");
    expect(built.mode).toBe("keyword_only");
    expect(warnings).toEqual([expect.stringContaining("Vector search failed for this question (no network)")]);
  });

  it("reports hybrid while the model works, and the failure of a model nobody has asked yet", async () => {
    const working = await index(fakeEmbedder());
    await working.search("steel tank", all);
    expect(working.mode).toBe("hybrid");
    const { vectors } = await embedChunks(chunks, fakeEmbedder(), null);
    const broken = await createSearchIndex({ documents, chunks, embedder: failing, cache: { model: "fake", vectors } });
    await vi.waitFor(() => expect(broken.mode).toBe("keyword_only"));
  });

  it("says when vector search is switched off or a passage has no document", async () => {
    expect((await index(null)).warnings).toEqual([expect.stringContaining("switched off")]);
    const orphan = { ...chunks[0]!, id: "orphan", docId: "nowhere" };
    const built = await createSearchIndex({ documents, chunks: [...chunks, orphan], embedder: fakeEmbedder(), cache: null });
    expect(built.warnings).toEqual([expect.stringContaining("1 passages belong to a document that is not loaded")]);
  });
});

describe("vector store", () => {
  it("ranks by direction, not length, and rejects vectors it cannot compare", () => {
    const store = createMemoryVectorStore();
    store.add("long", [10, 10]);
    store.add("close", [1, 0.1]);
    expect(store.search([1, 0], 2, () => true).map((h) => h.id)).toEqual(["close", "long"]);
    expect(() => store.add("bad", [1, 2, 3])).toThrow("expected 2");
    expect(() => store.add("zero", [0, 0])).toThrow("empty or invalid");
  });
});

describe("vector cache", () => {
  const directory = mkdtempSync(join(tmpdir(), "vectors-"));
  afterAll(() => rmSync(directory, { recursive: true }));
  const path = join(directory, "vectors.json");

  it("embeds each text once and only again when the text or model changes", async () => {
    const first = fakeEmbedder();
    writeVectorCache(path, await embedChunks(chunks, first, null));
    expect(first.embedded).toHaveLength(chunks.length);

    const second = fakeEmbedder();
    const changed = [{ ...chunks[0]!, text: "New tank text." }, ...chunks.slice(1)];
    const cache = await embedChunks(changed, second, readVectorCache(path));
    expect(second.embedded).toEqual(["New tank text."]);
    expect(Object.keys(cache.vectors)).not.toContain(textHash(embeddingText(chunks[0]!)));

    const otherModel = { ...fakeEmbedder(), model: "other" };
    await embedChunks(chunks, otherModel, readVectorCache(path));
    expect(otherModel.embedded).toHaveLength(chunks.length);
  });

  it("returns the numbers it stored", () => {
    writeVectorCache(path, { model: "fake", vectors: { x: [0.5, -0.25, 2] } });
    expect(readVectorCache(path)).toEqual({ model: "fake", vectors: { x: [0.5, -0.25, 2] } });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ model: "fake", vectors: { x: "AAAAPwAAgL4AAABA" } });
  });

  it("treats a missing file as empty but refuses a damaged one", () => {
    expect(readVectorCache(join(directory, "none.json"))).toBeNull();
    writeFileSync(path, "{}");
    expect(() => readVectorCache(path)).toThrow();
  });
});
