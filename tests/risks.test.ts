import { beforeAll, describe, expect, it } from "vitest";
import { parcelRisks } from "../src/retrieval/risks.ts";
import type { ParcelRisks, Workbench } from "../src/server/contract.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import { build, dataDir, seedFiles, today } from "./helpers.ts";
import { seedWithDocuments } from "./retrieval-fixtures.ts";

const titles = ({ risks }: ParcelRisks) => risks.map((r) => `${r.kind}: ${r.title}`);
const risksOf = (parcelId: string) => parcelRisks(seedWithDocuments(), parcelId, today);

describe("what to check on a parcel", () => {
  it("finds the lien on an affiliate and the owner's statement it contradicts", () => {
    expect(titles(risksOf("PE-1001")).slice(0, 3)).toEqual([
      "conflict: The owner says there are no debts, but the debt register shows one",
      "affiliate_lien: $4,200,000 mortgage owed by another company in the owner's group",
      'unfinished_work: Not done when the report was written: "A vapor barrier must be installed before residential occupancy."',
    ]);
  });

  it("keeps a lien on the parcel, a conflict and a match by name apart", () => {
    const found = titles(risksOf("PE-1002"));
    expect(found).toContain("lien: $2,750,000 mortgage on this property");
    expect(found).toContain("conflict: The city's zoning register and a document disagree about the zoning");
    expect(found).toContain("possible_lien: $185,000 court debt that may be the owner's. Only the name looks similar");
  });

  it("states a covenant, and which documents are absent", () => {
    expect(titles(risksOf("PE-1006"))).toContain("covenant: A signed restriction bans: apartment building");
    expect(titles(risksOf("PE-1005"))).toEqual(expect.arrayContaining(["missing_document: No inspection report on file", "missing_document: No zoning disclosure on file"]));
  });

  it("leaves out released liens and finished work", () => {
    for (const { risks } of ["PE-1001", "PE-1002", "PE-1003", "PE-1004", "PE-1005", "PE-1006"].map(risksOf)) {
      for (const text of risks.flatMap((r) => r.facts).map((f) => f.text)) expect(text).not.toMatch(/is a released|completed as of/);
    }
  });

  it("gives every risk a source, except an absent document, and holds the records behind it", () => {
    const { risks, graph } = risksOf("PE-1001");
    const nodes = new Set(graph.nodes.map((n) => n.id));
    for (const risk of risks.filter((r) => r.kind !== "missing_document")) {
      expect(risk.facts.length).toBeGreaterThan(0);
      for (const fact of risk.facts) {
        expect(fact.sources.length).toBeGreaterThan(0);
        for (const id of fact.evidence.nodes) expect(nodes).toContain(id);
      }
    }
  });

  it("says when an unknown owner keeps liens from being checked", () => {
    const files = seedFiles();
    files.ownership = files.ownership.split("\n").filter((line) => !line.includes("PE-1004")).join("\n");
    expect(titles(parcelRisks(build(files), "PE-1004", today))).toContain("missing_document: No owner on record, so debts of the owner could not be checked");
  });
});

describe("risks beside an answer", () => {
  let workbench: Workbench;
  beforeAll(async () => { workbench = await createWorkbench({ dataDir, model: null, embedder: null }); });
  const beside = async (question: string) => (await workbench.ask(question)).alsoOnRecord.flatMap(titles);

  it("shows a lien that the question missed", async () => {
    expect(await beside("Who owns Parcel D and is the ground clean?")).toEqual(expect.arrayContaining([
      "lien: $128,400 unpaid tax on this property", expect.stringMatching(/^unfinished_work: Nothing shows this was done: "The tank must be emptied/),
    ]));
  });

  it("does not repeat what the answer shows", async () => {
    const found = (await beside("What liens affect Parcel A?")).join("\n");
    expect(found).not.toMatch(/lien:|mortgage/);
    expect(found).toContain("unfinished_work");
    expect((await beside("What environmental mitigation does Parcel E need?")).join("\n")).not.toContain("No inspection report");
  });

  it("stays silent without a named parcel", async () => {
    expect(await beside("Is mixed-use development allowed?")).toEqual([]);
    expect(await beside("Which parcels have an active lien?")).toEqual([]);
  });
});
