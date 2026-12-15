import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SourceDocument } from "../src/core/documents.ts";
import { chunkDocuments } from "../src/ingest/chunk-documents.ts";
import { loadDocuments } from "../src/ingest/load-documents.ts";
import { dataDir } from "./helpers.ts";

const header = (page: number) => `Site Report\nAcme Surveys | Issued 2025-03-04 | Parcel PE-7 | Page ${page} of 2\n`;
const document = (...bodies: string[]): SourceDocument => ({
  docId: "doc", title: "Site Report", issuer: "Acme Surveys", issuedOn: "2025-03-04", parcelId: "PE-7",
  pages: bodies.map((body, i) => ({ page: i + 1, text: header(i + 1) + body })),
});
const summary = (doc: SourceDocument) => chunkDocuments([doc]).map((c) => [c.id, c.heading, c.text]);

describe("chunks", () => {
  it("splits by heading and gives readable IDs", () => {
    expect(summary(document("1. Scope\nA visit.\n2. Required mitigation\nRemove the tank.\nAppendix A. Photo log\nPhoto 1"))).toEqual([
      ["doc/p1/1-scope", "1. Scope", "1. Scope\nA visit."],
      ["doc/p1/2-required-mitigation", "2. Required mitigation", "2. Required mitigation\nRemove the tank."],
      ["doc/p1/appendix-a-photo-log", "Appendix A. Photo log", "Appendix A. Photo log\nPhoto 1"],
    ]);
  });

  it("never crosses a page, and carries the heading over", () => {
    expect(summary(document("1. Scope\nThe first half", "and the second half.\n2. Findings\nNothing."))).toEqual([
      ["doc/p1/1-scope", "1. Scope", "1. Scope\nThe first half"],
      ["doc/p2/1-scope", "1. Scope", "and the second half."],
      ["doc/p2/2-findings", "2. Findings", "2. Findings\nNothing."],
    ]);
  });

  it("keeps text that has no heading, under the document title", () => {
    expect(summary(document("Loose text."))).toEqual([["doc/p1/site-report", "Site Report", "Loose text."]]);
  });

  it("does not take a numbered sentence for a heading", () => {
    expect(summary(document("1. Scope\nWork took place on 4 and\n5. August was dry."))).toHaveLength(1);
  });

  it("splits a long section at sentence ends and numbers the parts", () => {
    const sentence = `${"word ".repeat(59)}end.`;
    const chunks = chunkDocuments([document(`1. Scope\n${Array(5).fill(sentence).join(" ")}`)]);
    expect(chunks.map((c) => c.id)).toEqual(["doc/p1/1-scope", "doc/p1/1-scope/2", "doc/p1/1-scope/3"]);
    for (const { text } of chunks) {
      expect(text.length).toBeLessThanOrEqual(800);
      expect(text.endsWith("end.")).toBe(true);
    }
  });

  it("cuts text without sentences or spaces", () => {
    expect(chunkDocuments([document("x".repeat(2000))]).map((c) => c.text.length)).toEqual([800, 800, 400]);
  });

  it("covers every page of the seed documents with exact offsets and unique IDs", async () => {
    const { documents } = await loadDocuments(join(dataDir, "documents"));
    const chunks = chunkDocuments(documents);
    expect(new Set(chunks.map((c) => c.id)).size).toBe(chunks.length);
    for (const { docId, parcelId, pages } of documents) {
      for (const { page, text } of pages) {
        const onPage = chunks.filter((c) => c.docId === docId && c.page === page);
        for (const chunk of onPage) {
          expect(text.slice(chunk.start, chunk.end)).toBe(chunk.text);
          expect(chunk.parcelId).toBe(parcelId);
        }
        // Only the three header lines may be missing.
        const body = text.split("\n").slice(3).join("").replace(/\s/g, "");
        expect(onPage.map((c) => c.text).join("").replace(/\s/g, ""), `${docId} page ${page}`).toBe(body);
      }
    }
  });
});
