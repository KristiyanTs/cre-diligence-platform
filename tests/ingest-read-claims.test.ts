import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { SourceDocument } from "../src/core/documents.ts";
import { documentKind } from "../src/ingest/document-kind.ts";
import { readClaims } from "../src/ingest/read-claims.ts";

const document = (docId: string, title: string, text: string, parcelId: string | null = "PE-1005"): SourceDocument =>
  ({ docId, title, issuer: "Test Office", issuedOn: "2026-01-01", parcelId, pages: [{ page: 1, text }] });
const report = document("inspection-E", "Property Inspection Report", "1. Findings\nOil was found.");
const disclosure = document("zoning-E", "Municipal Zoning Disclosure", "The parcel is in the LI-1 district.");

const directory = mkdtempSync(join(tmpdir(), "claims-"));
afterAll(() => rmSync(directory, { recursive: true }));
const path = join(directory, "model-claims.json");
const none = join(directory, "none.json");
const save = (value: unknown) => writeFileSync(path, JSON.stringify(value));
const messages = (from: string, ...documents: SourceDocument[]) => readClaims(from, documents).issues.map((i) => i.message);

describe("kind of document", () => {
  it.each([
    ["Property Inspection Report", "inspection"], ["Phase II Subsurface Investigation", "inspection"], ["Groundwater Sampling Results", "inspection"], ["Phase I Report", "inspection"],
    ["Municipal Zoning Disclosure", "zoning"], ["Letter from the Surveyor", "other"],
  ])("%s -> %s", (title, kind) => expect(documentKind({ title, docId: "doc-1" })).toBe(kind));
});

describe("documents read by rules", () => {
  it("has nothing to report when each gives what its kind should", () => {
    const { claims, issues } = readClaims(none, [report, disclosure]);
    expect(claims.map((c) => c.kind)).toEqual(["finding", "zoning"]);
    expect(issues).toEqual([]);
  });

  it("reports a disclosure without a district, a report without findings and a document without any statement", () => {
    expect(messages(none,
      document("z", "Municipal Zoning Disclosure", "See the attached map."),
      document("i", "Phase II Subsurface Investigation", "Benzene levels were high."),
      document("o", "Letter from the Surveyor", "Thank you for your payment."),
    )).toEqual([
      "z: no zoning district could be read from this disclosure, so it was not compared with the zoning registry. Read the document itself",
      "i: no finding or required work could be read from this report. Read the document itself",
      "o: no statement could be read from this document. Read the document itself",
    ]);
  });

  it("expects nothing of a document about no parcel", () => {
    expect(messages(none, document("memo", "Memo", "Nothing here.", null))).toEqual([]);
  });
});

describe("claims a model extracted earlier", () => {
  const finding = { id: "m1", docId: "inspection-E", page: 1, parcelId: "PE-1005", kind: "finding", summary: "Oil", quote: "Oil was found.", method: "llm" };

  it("are used as they are", () => {
    save([finding]);
    expect(readClaims(path, [report])).toEqual({ claims: [finding], issues: [] });
  });

  it("do not hide a document added later", () => {
    save([finding]);
    const { claims, issues } = readClaims(path, [report, disclosure]);
    expect(claims).toMatchObject([{ id: "m1" }, { kind: "zoning", district: "LI-1", method: "rule" }]);
    expect(issues).toMatchObject([{ recordId: "zoning-E", message: expect.stringContaining("not in model-claims.json") }]);
  });

  it.each([
    ["a field is wrong", [{ ...finding, page: 0 }]], ["a kind is unknown", [{ ...finding, kind: "rumor" }]], ["it is not a list", { claims: [] }],
  ])("are replaced by rules, with an issue, when %s", (_name, content) => {
    save(content);
    const { claims, issues } = readClaims(path, [report]);
    expect(claims).toMatchObject([{ kind: "finding", method: "rule" }]);
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("model-claims.json is not valid")]);
  });

  it("are replaced by rules when the file is not JSON", () => {
    writeFileSync(path, "{oops");
    expect(readClaims(path, [report]).claims).toHaveLength(1);
  });
});
