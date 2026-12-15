import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import answerKey from "../data/answer-key.json";
import recordings from "../evaluation/recordings.json";
import { loadTextDocuments } from "../src/ingest/load-documents.ts";
import { mergeRegistries, parseRegistries } from "../src/core/registry.ts";
import { readVectorCache } from "../src/retrieval/vector-cache.ts";
import { chooseModel } from "../src/server/choose-model.ts";
import type { PropertyListRequest, Workbench } from "../src/server/contract.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import { dataDir, seedFiles } from "./helpers.ts";

// All 5,000 properties, as the app loads them.

let workbench: Workbench;
let seconds = 0;
beforeAll(async () => {
  const start = performance.now();
  workbench = await createWorkbench({ dataDir, portfolioDir: join(dataDir, "portfolio"), ...chooseModel({ NODE_ENV: "test", ANSWER_MODE: "recorded" }, recordings),
    // As on a server that cannot download the embedding model.
    embedder: { model: readVectorCache(join(dataDir, "chunk-vectors.json"))!.model, embed: () => Promise.reject(new Error("no download")) } });
  seconds = (performance.now() - start) / 1000;
}, 60_000);
const folder = mkdtempSync(join(tmpdir(), "portfolio-"));
afterAll(() => rmSync(folder, { recursive: true }));

const list = (request: Partial<PropertyListRequest> = {}) => workbench.list({ text: "", kind: null, level: null, sort: "problems", page: 0, size: 20, ...request });

describe("5,000 properties", () => {
  it("load without a problem, in seconds", () => {
    expect(workbench.status()).toMatchObject({ issues: [], counts: { parcels: 5000 } });
    // Far above what it takes, to catch a return of the loops that once needed minutes.
    expect(seconds).toBeLessThan(20);
  });

  it("are counted in the same way as they are filtered", () => {
    const { totals } = list();
    expect(totals.all).toBe(5000);
    expect(totals.byLevel.reduce((a, b) => a + b)).toBe(5000);
    for (const [kind, count] of Object.entries(totals.byKind)) expect(list({ kind: kind as PropertyListRequest["kind"] }).found).toBe(count);
    for (const level of [0, 1, 2] as const) expect(list({ level }).found).toBe(totals.byLevel[level]);
  });

  it("come in pages that never repeat or skip one", () => {
    const ids = Array.from({ length: 250 }, (_, page) => list({ page }).rows.map((r) => r.id)).flat();
    expect(new Set(ids).size).toBe(5000);
    expect(list({ page: 250 }).rows).toEqual([]);
  });

  it("are found by address, owner and number, at the start of a word only", () => {
    expect(list({ text: "40 harbor" }).rows.map((r) => r.id)).toEqual(["PE-1002"]);
    expect(list({ text: "Harbor Point Hold" }).rows.map((r) => r.id)).toEqual(["PE-1002"]);
    for (const text of ["pe-3000", "3000"]) expect(list({ text }).rows.map((r) => r.id)).toContain("PE-3000");
    expect(list({ text: "arbor" }).found).toBe(0);
  });

  it("are found by label, by a number without its hyphen and by a street in short", () => {
    for (const [text, id] of [["Parcel A", "PE-1001"], ["parcel 1500", "PE-1500"], ["parcel PE-1500", "PE-1500"], ["pe1500", "PE-1500"], ["425 willow st.", "PE-1007"]] as const) {
      expect(list({ text }).rows.map((r) => r.id), text).toEqual([id]);
    }
    expect(list({ text: "cooper rd" }).found).toBe(list({ text: "cooper road" }).found);
  });

  it("are sorted by what is owed", () => {
    const owed = list({ sort: "owed", size: 100 }).rows.map((r) => r.owed);
    expect(owed).toEqual(owed.toSorted((a, b) => b - a));
  });
});

describe("one property among 5,000", () => {
  it("shows the same as without the others", async () => {
    const alone = await createWorkbench({ dataDir, model: null, embedder: null });
    for (const id of ["PE-1001", "PE-1002", "PE-1003", "PE-1004", "PE-1005", "PE-1006"]) expect(workbench.property(id)!.summary).toEqual(alone.property(id)!.summary);
  });

  it("names the folder of its records", () => {
    const { uses } = workbench.property("PE-3000")!.summary;
    expect(uses[0]!.facts[0]!.sources[0]).toMatchObject({ folder: "portfolio" });
  });

  it("knows the others in its group", () => {
    const { group } = workbench.property("PE-1001")!;
    expect(group).toMatchObject({ head: { name: "Larkspur Capital Partners LP" }, properties: [{ id: "PE-1001" }, { id: "PE-1006", owed: 4_200_000, debtText: "mortgage" }] });
    expect(workbench.property("PE-1003")!.group).toBeNull();
  });

  it("is connected to a number of records that can be drawn", () => {
    for (const { id } of list({ size: 300 }).rows) {
      const { nodes, edges } = workbench.connected(id)!;
      expect(nodes.length).toBeLessThanOrEqual(420);
      const shown = new Set(nodes.map((n) => n.id));
      expect(edges.every((e) => shown.has(e.from) && shown.has(e.to))).toBe(true);
    }
    expect(workbench.connected("PE-9999")).toBeNull();
    expect(workbench.property("PE-9999")).toBeNull();
  });
});

describe("questions with 5,000 properties", () => {
  it("replay every saved answer the page offers", async () => {
    for (const id of ["Q01", "Q04", "Q05", "Q08", "Q09"]) {
      const { question } = answerKey.questions.find((q) => q.id === id)!;
      const response = await workbench.ask(question);
      expect(response.error, id).toBeNull();
      // Parcel E has no inspection report, so its question stops before the model.
      expect(response.mode?.kind, id).toBe(id === "Q09" ? undefined : "recorded");
    }
  });

  it("find the passages of a property that has no PDF", async () => {
    const { pack } = await workbench.ask("What did the inspection find at PE-1007?");
    expect(pack.passages[0]).toMatchObject({ docId: "inspection-PE-1007-2023" });
    expect(new Set(pack.passages.map((p) => p.parcelId))).toEqual(new Set(["PE-1007", null]));
  });

  const asked = async (question: string, parcelId?: string) => {
    const { status, summary, pack } = await workbench.ask(question, { parcelId });
    return { status, summary, warnings: pack.warnings.join(), parcels: pack.entities.filter((e) => e.type === "parcel").map((e) => e.id), companies: pack.entities.filter((e) => e.type === "company").map((e) => e.label), text: pack.facts.map((f) => f.text).join("\n") };
  };

  it("read a year as a year, although a parcel has that number", async () => {
    for (const question of ["Who owned PE-1001 until 2019?", "Who owned Parcel A until 2019?", "What does inspection-PE-1001-2017 say?", "Was Parcel A, 2019, zoned for homes?"]) {
      expect((await asked(question)).parcels, question).toEqual(["PE-1001"]);
    }
    for (const [question, parcels] of [["Who owns PE-2019?", ["PE-2019"]], ["Who owns Parcel 2019?", ["PE-2019"]], ["Who owns parcels 2018 and 2019?", ["PE-2018", "PE-2019"]], ["Who owns PE-2018 and 2019?", ["PE-2018", "PE-2019"]], ["Who owns PE-1001, 1002?", ["PE-1001", "PE-1002"]]] as const) {
      expect((await asked(question)).parcels, question).toEqual(parcels);
    }
  });

  it("know a company that is named after its address", async () => {
    for (const question of ["Is 425 Willow Street LP in debt?", "Does 425 Willow Street LP own other property?"]) {
      expect(await asked(question), question).toMatchObject({ companies: ["425 Willow Street LP"], parcels: [] });
    }
    expect((await asked("Who owns 425 Willow Street?")).parcels).toEqual(["PE-1007"]);
    expect((await asked("Is 499 Willow Street LP in debt?")).status).toBe("not_found");
  });

  it("know one officer from another with the same surname", async () => {
    const one = await asked("What does V. A. Nakamura own?");
    expect(one.status).not.toBe("needs_clarification");
    expect(one.companies).toHaveLength(1);
  });

  it("answer what a company or the owner on screen owns, and say what that covers", async () => {
    const harbor = await asked("Does Harbor Point Holdings LLC own other properties?");
    expect(harbor).toMatchObject({ status: "answered", warnings: expect.stringContaining("not every property on record") });
    expect(harbor.text).toContain("PE-1002");
    expect((await asked("What other buildings does the owner have?", "PE-1001")).text).toContain("PE-1006");
  });

  it("send a question about all of them to the list", async () => {
    const response = await workbench.ask("Which parcels have liens?");
    expect(response.status).toBe("needs_clarification");
    expect(response.summary).toContain("5,000 properties");
  });
});

describe("added folders", () => {
  it("keep the first of two records with one ID, and say so", () => {
    const merged = mergeRegistries(parseRegistries(seedFiles()), parseRegistries({ parcels: seedFiles().parcels }, "more"));
    expect(merged.parcels).toHaveLength(6);
    expect(merged.parcels.every((p) => !p.source.folder)).toBe(true);
    expect(merged.issues).toHaveLength(6);
  });

  it("stop the start when a file is missing, because its records would read as none", async () => {
    const copy = join(folder, "incomplete");
    cpSync(join(dataDir, "portfolio"), copy, { recursive: true });
    rmSync(join(copy, "liens.csv"));
    await expect(createWorkbench({ dataDir, portfolioDir: copy, model: null, embedder: null })).rejects.toThrow("liens.csv");
  });

  it("report missing and blank pages, and an ID used twice", () => {
    const path = join(folder, "pages.jsonl");
    const page = (n: number, text = "1. Scope\nText.") => `Property Inspection Report\nTester | Issued 2024-02-03 | Parcel PE-1 | Page ${n} of 2\n${text}`;
    writeFileSync(path, [{ docId: "short", pages: [page(1)] }, { docId: "blank", pages: [page(1), page(2, "")] }, { docId: "blank", pages: [page(1), page(2)] }, { docId: "taken", pages: [page(1), page(2)] }].map((d) => JSON.stringify(d)).join("\n"));
    const { documents, issues } = loadTextDocuments(path, ["taken"]);
    expect(documents.map((d) => [d.docId, d.pages.length])).toEqual([["short", 1], ["blank", 1]]);
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("says it has 2 pages"), expect.stringContaining("page 2 has no readable text"), expect.stringContaining("same ID"), expect.stringContaining("same ID")]);
  });

  it("report a damaged line of the documents, and read the others", () => {
    const path = join(folder, "documents.jsonl");
    const page = "Property Inspection Report\nTester | Issued 2024-02-03 | Parcel PE-1 | Page 1 of 1\n1. Scope\nText.";
    writeFileSync(path, ["{broken", JSON.stringify({ docId: "no-header", pages: ["text"] }), JSON.stringify({ docId: "good", pages: [page] }), ""].join("\n"));
    const { documents, issues } = loadTextDocuments(path);
    expect(documents).toMatchObject([{ docId: "good", parcelId: "PE-1", issuedOn: "2024-02-03", textOnly: true }]);
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("line 1"), expect.stringContaining("line 2")]);
  });

  it("refuse a position that is not on Earth", () => {
    const { issues } = parseRegistries({ parcels: seedFiles().parcels.replace("39.30412", "139.30412") });
    expect(issues).toMatchObject([{ file: "parcels", row: 2 }]);
  });
});
