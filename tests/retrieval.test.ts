import { describe, expect, it } from "vitest";
import type { BuiltGraph } from "../src/core/graph.ts";
import { QueryInputError } from "../src/core/queries.ts";
import { retrieve } from "../src/retrieval/retrieve.ts";
import { createSearchIndex } from "../src/retrieval/search.ts";
import { build, buildEdited, seedFiles, today } from "./helpers.ts";
import { chunks, documents, fakeEmbedder, seedWithDocuments, withDocuments } from "./retrieval-fixtures.ts";

const seed = seedWithDocuments();
const index = await createSearchIndex({ documents, chunks, embedder: fakeEmbedder(), cache: null });
const ask = (question: string, built: BuiltGraph = seed, chosenDate: string | null = null) =>
  retrieve({ question, registryDate: today, chosenDate }, { built, documents, index });
async function evidence(question: string, built?: BuiltGraph, chosenDate?: string) {
  const result = await ask(question, built, chosenDate);
  if (result.kind !== "evidence") throw new Error(`stopped: ${result.message}`);
  return result.pack;
}

describe("stops before any model call", () => {
  it.each([
    ["Who owns PE-9998?", "not_found", "PE-9998 is not in the parcel registry."],
    ["Compare the liens of Parcel A and Parcel Q", "not_found", "Parcel Q is not in the parcel registry."],
    ["What does Bluefin Estates LLC own?", "not_found", "Bluefin Estates LLC is not in the company registry."],
    ["What is LIEN-009?", "not_found", "LIEN-009 is not in the lien registry."],
    ["Is mixed use allowed in LI-2?", "not_found", "LI-2 is not a zoning district on record. Districts on record: CG-2, CN-1, LI-1, MX-3."],
    ["Does Bluefin Estates LLC own Parcel A?", "not_found", "Bluefin Estates LLC is not in the company registry."],
    ["Who owned Parcel A a few years ago?", "needs_clarification", '"a few years ago" is not a clear date. Write it as year-month-day, for example 2019-07-01.'],
    ["Can we build apartments?", "needs_clarification", "The answer depends on the parcel. Which one do you mean? Name it, for example Parcel A, PE-1001 or a street address."],
    ["Who owned Parcel A on 06/07/2018?", "needs_clarification", '"06/07/2018" is not a clear date. Write it as year-month-day, for example 2019-07-01.'],
    ["Is there contamination at Parcel E?", "insufficient_evidence",
      "This cannot be determined. No inspection report for Parcel E (PE-1005), so its environmental and building condition cannot be determined."],
    ["What did the 2021 inspection of Parcel A find?", "insufficient_evidence", "This cannot be determined. No document issued in 2021 for Parcel A (PE-1001)."],
    ["Was asbestos found in property of Harbor Point Holding Co.?", "insufficient_evidence",
      "No parcel owned by Harbor Point Holding Co., or by a company it controls, was found in these records as of 2026-12-01, so there is no property to check."],
  ])("%s", async (question, status, message) => {
    expect(await ask(question)).toMatchObject({ kind: "stopped", status, message, pack: { facts: [], passages: [], conflicts: [] } });
  });

  it("warns that an unreadable parcel row may be the reason for not finding one", async () => {
    const built = withDocuments(buildEdited("parcels", "PE-1003,Parcel C,7 Foundry Lane,15800", "PE-1003,Parcel C,7 Foundry Lane,many"));
    const result = await ask("Who owns PE-1003?", built);
    expect(result).toMatchObject({ kind: "stopped", status: "not_found" });
    expect(result.pack.warnings).toContainEqual(expect.stringContaining("Problem in the parcel registry, row 4 (PE-1003)"));
  });

  it("throws on an invalid date, and on one the records do not reach", async () => {
    await expect(ask("Who owns Parcel A?", seed, "yesterday")).rejects.toThrow("Not a valid date");
    await expect(ask("Who owns Parcel A?", seed, "2026-12-02")).rejects.toThrow(QueryInputError);
    await expect(ask("Who owns Parcel A?", seed, today)).resolves.toMatchObject({ kind: "evidence" });
  });
});

describe("evidence", () => {
  it("answers a graph question without searching documents", async () => {
    const pack = await evidence("Who owns Parcel A?");
    expect(pack).toMatchObject({ route: "graph", asOf: today, passages: [], missing: [], warnings: [] });
    expect(pack.facts.map((f) => f.id)).toEqual(["owner:PE-1001:C-001:2026-12-01", "control:C-001:2026-12-01"]);
  });

  it("uses each date in the question and adds today's position", async () => {
    const pack = await evidence("How was Parcel A zoned on 2015-05-05?");
    expect(pack.asOf).toBe("2015-05-05");
    expect(pack.routeReason).toContain("As of 2015-05-05, taken from the question");
    expect(pack.facts.map((f) => f.id)).toEqual(expect.arrayContaining(["zoning:PE-1001:CG-2:2015-05-05", "zoning:PE-1001:LI-1:2026-12-01"]));
  });

  it("uses the chosen date when the question names none, and today's lien beside it", async () => {
    const pack = await evidence("Does Parcel B have liens?", seed, "2023-01-01");
    expect(pack.routeReason).toContain("the date chosen on the page");
    expect(pack.facts.map((f) => f.id)).toEqual(expect.arrayContaining(["lien:LIEN-002:PE-1002:2023-01-01", "lien:LIEN-004:PE-1002:2026-12-01"]));
    expect((await evidence("How was Parcel A zoned on 1 July 2019?", seed, "2010-01-01"))).toMatchObject({ asOf: "2019-07-01", warnings: [] });
  });

  it("keeps today's zoning conflict in an answer about the past or a period", async () => {
    for (const question of ["Since 2020, could Parcel B be used for apartments?", "How was Parcel B zoned on 2012-05-05?"]) {
      expect((await evidence(question)).conflicts, question).toMatchObject([{ unresolved: true }]);
    }
  });

  it("includes parcels of controlled companies, with the path, and not those of a minority stake", async () => {
    const pack = await evidence("Are there environmental issues at any Larkspur Capital Partners LP property?");
    expect(pack.facts.find((f) => f.id === "property:C-010:PE-1006:2026-12-01")?.text).toBe(
      "As of 2026-12-01, Larkspur Capital Partners LP controls Quayside Cold Storage LLC, the recorded owner of Parcel F (PE-1006): " +
      "Larkspur Capital Partners LP owns 80% of Larkspur Industrial Group LLC and Larkspur Industrial Group LLC owns 100% of Quayside Cold Storage LLC.");
    expect(pack.facts.find((f) => f.id === "property:C-010:PE-1005:2026-12-01")?.text).toContain("do not show that Larkspur Capital Partners LP controls Millrace Court LLC");
    expect(pack.facts.map((f) => f.id)).toContain("claim:A-barrier");
    expect(new Set(pack.passages.map((p) => p.parcelId))).toEqual(new Set(["PE-1001", "PE-1006", null]));
  });

  it("answers for a lien named beside a parcel it does not touch", async () => {
    const { facts } = await evidence("Does LIEN-003 affect Parcel B?");
    expect(facts.find((f) => f.id === "lien:LIEN-003:unlinked:2026-12-01")?.text).toContain("These records show no claim by it on Parcel B (PE-1002)");
    expect((await evidence("Does LIEN-009 affect Parcel B?")).missing).toEqual(["LIEN-009 is not in the lien registry."]);
  });

  it("answers about size, officers and issuers with that fact and little else", async () => {
    expect((await evidence("How big is Parcel A?")).facts.map((f) => f.text)).toEqual([
      'The parcel registry records Parcel A (PE-1001) at 18 Tannery Row with a lot area of 42,000 square feet, a building area of 31,500 square feet and the existing use "vacant workshop". ' +
      "It gives no date for these details, and an existing use is not a permission.",
    ]);
    const { facts } = await evidence("Who are the officers of Tannery Row Holdings LLC?");
    expect(facts.find((f) => f.id === "officers:C-001")?.text).toContain("a lead to follow up, not evidence of control");
    expect((await evidence("Who inspected Parcel D?")).facts.find((f) => f.id === "document:insp-D")?.text).toContain("Test Issuer");
  });

  it("says when the registries do not record the subject", async () => {
    expect((await evidence("What is the rent of the tank site at Parcel D?")).missing[0]).toContain("The registries do not record rent.");
    expect((await evidence("Does Parcel D have a fence?")).missing[0]).toContain("This question matches nothing the registries record.");
  });

  it("states former ownership of a company, and where the records of a parcel begin", async () => {
    expect((await evidence("Is Ellery Tannery Works Inc. an owner?")).facts.map((f) => f.id))
      .toEqual(expect.arrayContaining(["owner:PE-1001:C-011:1998-04-20", "owns:C-011:none:2026-12-01"]));
    expect((await evidence("Who were the previous owners of Parcel C?")).facts.map((f) => f.text))
      .toContain("The ownership records of Parcel C (PE-1003) start on 2021-03-09. They name no owner before that date.");
  });

  it("looks up a company asked about in unknown words, including liens against one that owns nothing", async () => {
    const pack = await evidence("Who signs for Harbor Point Holding Co.?");
    expect(pack.facts.map((f) => f.id)).toEqual(expect.arrayContaining(["officers:C-008", "lien:LIEN-003:C-008:2026-12-01", "owns:C-008:none:2026-12-01"]));
    expect(pack.passages.filter((p) => p.parcelId !== null)).toEqual([]);
    expect((await evidence("Until when did Ellery Tannery Works Inc. hold Parcel A?")).facts.map((f) => f.id)).toContain("owner:PE-1001:C-011:1998-04-20");
  });

  it("combines rules, covenant, conflict and passages for a permission question", async () => {
    const pack = await evidence("Can Parcel F be turned into housing?");
    expect(pack.route).toBe("both");
    expect(pack.facts.map((f) => f.id)).toEqual(expect.arrayContaining(["permission:PE-1006:multifamily_residential:LI-1:2026-12-01", "claim:F-covenant"]));
    expect(pack.passages.map((p) => p.parcelId)).not.toContain("PE-1001");
    expect((await evidence("Can Parcel B be turned into housing?")).conflicts).toHaveLength(1);
  });

  it("keeps the facts but says what is missing when only part can be answered", async () => {
    const pack = await evidence("Can Parcel E be converted to a hotel?");
    expect(pack.missing).toEqual([
      "No inspection report for Parcel E (PE-1005), so its environmental and building condition cannot be determined.",
      'The use rules have no category for "hotel". They cover mixed use, multifamily residential, retail, office, light industrial.',
    ]);
  });

  it("cites only facts that are in the pack, each once", async () => {
    for (const question of ["Can Parcel B be turned into housing?", "Is the owner's lien statement for Parcel A true?", "Which parcels have liens?"]) {
      const pack = await evidence(question);
      const ids = pack.facts.map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of pack.conflicts.flatMap((c) => c.positions.flatMap((p) => p.citationIds))) expect(ids).toContain(id);
      for (const fact of pack.facts) expect(fact.sources.length, fact.id).toBeGreaterThan(0);
    }
  });

  it("covers every parcel, and liens tied to none, when asked about all", async () => {
    const ids = (await evidence("Which parcels have liens?")).facts.map((f) => f.id);
    for (const parcel of ["PE-1001", "PE-1002", "PE-1003", "PE-1004", "PE-1005", "PE-1006"]) {
      expect(ids.some((id) => id.startsWith(`owner:${parcel}`)), parcel).toBe(true);
    }
    expect(ids).toContain("lien:LIEN-003:2026-12-01");
    expect(ids).not.toContain("lien:LIEN-001:2026-12-01");
  });

  it("searches every parcel's documents and names the uninspected ones", async () => {
    const pack = await evidence("Which parcels need environmental mitigation?");
    expect(new Set(pack.passages.map((p) => p.parcelId))).toEqual(new Set(["PE-1001", "PE-1002", "PE-1004", "PE-1006", null]));
    expect(pack.missing).toEqual([
      "No inspection report for Parcel C (PE-1003), so its environmental and building condition cannot be determined.",
      "No inspection report for Parcel E (PE-1005), so its environmental and building condition cannot be determined.",
    ]);
  });

  it("answers about a company and how it relates to a parcel", async () => {
    const ids = (await evidence("Does Larkspur Capital Partners LP control the owner of Parcel A?")).facts.map((f) => f.id);
    expect(ids).toEqual(expect.arrayContaining(["link:C-001:C-010:2026-12-01", "owner:PE-1001:C-001:2026-12-01"]));
    expect((await evidence("What liens does Harbor Point Holding Co. have?")).facts.map((f) => f.id))
      .toEqual(expect.arrayContaining(["lien:LIEN-003:C-008:2026-12-01"]));
  });

  it("links the owners of two named parcels", async () => {
    const { facts } = await evidence("Do Parcel A and Parcel F have the same parent?");
    expect(facts.find((f) => f.id === "link:C-001:C-007:2026-12-01")?.text).toContain("are linked through common control");
  });

  it("puts unreadable records into plain warnings", async () => {
    const built = withDocuments(buildEdited("liens", "PE-1004,128400", "PE-1004,n/a"));
    expect((await evidence("What liens does Parcel D have?", built)).warnings)
      .toEqual(["Problem in the lien registry, row 7 (LIEN-006): amount_usd must be a plain number. This answer may be incomplete."]);
  });

  describe("a report the app cannot classify or read", () => {
    const askWith = async (title: string, parcelId: string) => {
      const extra = { docId: "extra-1", title, issuer: "Test Issuer", issuedOn: "2026-10-01", parcelId, pages: [{ page: 1, text: "Benzene was measured." }] };
      const all = [...documents, extra];
      const extraChunk = { id: "extra-1:1", docId: "extra-1", parcelId, page: 1, start: 0, end: 21, heading: "", text: "Benzene was measured." };
      const built = withDocuments(build(seedFiles()), all);
      const search = await createSearchIndex({ documents: all, chunks: [...chunks, extraChunk], embedder: null, cache: null });
      return retrieve({ question: "Is Parcel E contaminated?", registryDate: today }, { built, documents: all, index: search });
    };
    it("is shown, and not called missing", async () => {
      for (const title of ["Phase II Subsurface Investigation", "Letter from the Surveyor"]) {
        const { pack } = await askWith(title, "PE-1005");
        expect(pack.missing, title).toEqual([]);
        expect(pack.passages.map((p) => p.id), title).toContain("extra-1:1");
      }
      expect((await askWith("Letter from the Surveyor", "PE-1005")).pack.warnings[0]).toContain('"Letter from the Surveyor" of 2026-10-01 may be one');
    });
    it("is mentioned when its header names an unknown parcel", async () => {
      expect(await askWith("Property Inspection Report", "PE1005")).toMatchObject({
        status: "insufficient_evidence", message: expect.stringContaining('names an unknown parcel, "PE1005", and may belong to it'),
      });
    });
  });

  it("passes on a search that fell back to keywords", async () => {
    const keywordOnly = await createSearchIndex({ documents, chunks, embedder: null, cache: null });
    const result = await retrieve({ question: "Was a tank found at Parcel D?", registryDate: today }, { built: seed, documents, index: keywordOnly });
    expect(result.pack.passages[0]?.id).toBe("insp-D:1");
    expect(result.pack.warnings).toEqual([expect.stringContaining("keyword only")]);
  });
});
