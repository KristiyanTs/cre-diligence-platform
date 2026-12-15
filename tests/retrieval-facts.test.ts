import { describe, expect, it } from "vitest";
import { lienStatementConflicts, zoningConflicts } from "../src/retrieval/conflicts.ts";
import {
  claimFacts, companyLienFacts, companyLinkFacts, controlFacts, districtFact, lienFacts, ownerFacts, ownershipHistoryFacts, permissionFacts,
  permissionHistoryFacts, zoningFacts, type FactSet,
} from "../src/retrieval/facts.ts";
import { build, buildEdited, seedFiles, tinyFiles, today } from "./helpers.ts";
import { claims, documents, seedWithDocuments, withDocuments } from "./retrieval-fixtures.ts";

const seed = seedWithDocuments();
const texts = ({ facts }: FactSet) => facts.map((f) => f.text);
const tinyLien = (debtor: string, secured: string, rest = "100,active,2021-01-01,") => `L-1,tax,City,${debtor},${secured},${rest},I-1`;
const lienTexts = (lien: string, more: Parameters<typeof tinyFiles>[0] = {}, date = today) =>
  texts(lienFacts(build(tinyFiles({ liens: [lien], ...more })), "P-1", date));

describe("ownership and control facts", () => {
  it("states the owner with ID, evidence and source", () => {
    expect(ownerFacts(seed, "PE-1001", today).facts).toEqual([{
      id: "owner:PE-1001:C-001:2026-12-01",
      text: "As of 2026-12-01, the registry records Tannery Row Holdings LLC as the owner of Parcel A (PE-1001), since 2018-06-01.",
      key: false,
      evidence: { nodes: ["parcel:PE-1001", "company:C-001"], edges: ["owned:OWN-002"] },
      sources: [{ kind: "registry", file: "ownership", row: 3, recordId: "OWN-002" }],
    }]);
  });

  it("says none was found, not that none exists", () => {
    expect(texts(ownerFacts(seed, "PE-1001", "1990-01-01"))).toEqual(["No owner of Parcel A (PE-1001) was found in these records as of 1990-01-01."]);
  });

  it("lists earlier owners without repeating the current one", () => {
    expect(ownershipHistoryFacts(seed, "PE-1001", [today]).facts.map((f) => f.id)).toEqual(["owner:PE-1001:C-011:1998-04-20"]);
  });

  it("names no top company when ownership is circular", () => {
    expect(texts(controlFacts(seed, "C-004", today))).toEqual([
      "As of 2026-12-01, the recorded ownership of Gantry Avenue Partners LLC is circular: Stonemill Ventures LLC owns 60% of Gantry Avenue Partners LLC " +
      "and Gantry Avenue Partners LLC owns 55% of Stonemill Ventures LLC. No top company can be identified from these records. " +
      "The holder of the remaining 40% is not recorded.",
    ]);
  });

  it("calls a 40% stake a link, not control", () => {
    expect(texts(controlFacts(seed, "C-006", today))).toEqual([
      "No company controlling Millrace Court LLC was found in these records as of 2026-12-01. " +
      "Recorded stakes: Larkspur Industrial Group LLC owns 40% of Millrace Court LLC. A stake of 50% or less is a link, not control. " +
      "The holder of the remaining 60% is not recorded.",
    ]);
    expect(texts(companyLinkFacts(seed, "C-006", "C-007", today))[0]).toContain("the records do not show common control");
  });
});

describe("zoning facts", () => {
  it("keeps today's permission apart from history", () => {
    expect(texts(permissionFacts(seed, "PE-1001", "mixed_use", today))).toEqual([
      "As of 2026-12-01, under the registry's LI-1 zoning of Parcel A (PE-1001), mixed use is prohibited.",
    ]);
    expect(texts(permissionHistoryFacts(seed, "PE-1001", "mixed_use", today))).toEqual([
      "From 2004-03-01 until 2012-01-01 (end date not included), under CG-2 zoning of Parcel A (PE-1001), mixed use was conditional, so it needs a specific approval. This is history and does not show what is allowed today.",
      "From 2012-01-01 until 2019-07-01 (end date not included), under CG-2 zoning of Parcel A (PE-1001), mixed use was allowed by right. This is history and does not show what is allowed today.",
    ]);
  });

  it("switches district on the exact date", () => {
    expect(texts(zoningFacts(seed, "PE-1001", "2019-06-30"))[0]).toContain("as CG-2 General Commercial");
    expect(texts(zoningFacts(seed, "PE-1001", "2019-07-01"))[0]).toContain("as LI-1 Light Industrial");
  });

  it("does not turn a missing rule into a permission", () => {
    const built = build(tinyFiles({ zoning: ["Z-1,P-1,D-1,2010-01-01,,X-1"] }));
    expect(texts(permissionFacts(built, "P-1", "office", today))).toEqual([
      "As of 2026-12-01, under the registry's D-1 zoning of Parcel One (P-1), office is not covered by any use rule on file, so whether it is allowed cannot be determined.",
    ]);
    expect(texts(permissionFacts(built, "P-1", "office", "2000-01-01"))[0]).toContain("cannot be determined: no zoning district is recorded");
  });
});

describe("lien facts", () => {
  it("secured by the parcel, against a stranger", () => {
    expect(lienTexts(tinyLien("T-3,Cedar Sister LLC", "P-1"))).toEqual([
      "As of 2026-12-01, L-1 is an active $100 tax lien held by City against Cedar Sister LLC, recorded 2021-01-01. It is secured by Parcel One.",
    ]);
  });

  it("against the owner, unsecured or secured elsewhere", () => {
    expect(lienTexts(tinyLien("T-1,Alder Owner LLC", ""))).toEqual([
      "As of 2026-12-01, L-1 is an active $100 tax lien held by City against Alder Owner LLC, recorded 2021-01-01. The debtor is the owner of Parcel One. " +
      "No parcel is recorded as security, so whether it attaches to Parcel One needs legal review.",
    ]);
    expect(lienTexts(tinyLien("T-1,Alder Owner LLC", "P-2"))[0]).toContain("It is secured by Parcel Two (P-2), not by Parcel One.");
  });

  it("against a former owner", () => {
    const ownership = ["O-0,P-1,T-3,Cedar Sister LLC,2015-01-01,2022-01-01,2015-01-02,D-0", "O-1,P-1,T-1,Alder Owner LLC,2022-01-01,,2022-01-02,D-1"];
    expect(lienTexts(tinyLien("T-3,Cedar Sister LLC", ""), { ownership })).toEqual([
      "No active lien secured by Parcel One (P-1) or recorded against its current owner was found in these records as of 2026-12-01. Other active liens that may matter are listed separately.",
      "As of 2026-12-01, L-1 is an active $100 tax lien held by City against Cedar Sister LLC, recorded 2021-01-01. " +
      "The debtor owned Parcel One when the lien was recorded, until 2022-01-01. It may still attach to Parcel One and needs legal review.",
    ]);
  });

  it("against a former owner named without a company ID: a possible match that needs review", () => {
    const ownership = ["O-0,P-1,T-3,Cedar Sister LLC,2015-01-01,2022-01-01,2015-01-02,D-0", "O-1,P-1,T-1,Alder Owner LLC,2022-01-01,,2022-01-02,D-1"];
    const text = lienTexts(tinyLien(",Cedar Sister LLC", ""), { ownership })[1];
    expect(text).toContain('"Cedar Sister LLC" (no company ID)');
    expect(text).toContain("Cedar Sister LLC owned Parcel One when the lien was recorded, until 2022-01-01");
    expect(text).toContain("needs review");
    // Recorded after it sold the parcel, the lien has nothing to do with it.
    expect(lienTexts(tinyLien(",Cedar Sister LLC", "", "100,active,2023-01-01,"), { ownership })).toHaveLength(1);
  });

  it("against an affiliate: exposure, not a claim on the parcel", () => {
    expect(texts(lienFacts(seed, "PE-1001", today))).toEqual([
      "No active lien secured by Parcel A (PE-1001) or recorded against its current owner was found in these records as of 2026-12-01. Other active liens that may matter are listed separately.",
      "As of 2026-12-01, LIEN-001 is an active $4,200,000 mortgage held by First Ellery Bank against Quayside Cold Storage LLC, recorded 2023-06-15. " +
      "The debtor is an affiliate of the owner of Parcel A through common control: Larkspur Capital Partners LP owns 100% of Tannery Row Holdings LLC, " +
      "Larkspur Capital Partners LP owns 80% of Larkspur Industrial Group LLC and Larkspur Industrial Group LLC owns 100% of Quayside Cold Storage LLC. " +
      "This is exposure through an affiliate, not a claim on Parcel A. It is secured by Parcel F (PE-1006), not by Parcel A.",
    ]);
  });

  it("possible name match: needs review", () => {
    const found = lienFacts(seed, "PE-1002", today).facts.find((f) => f.id === "lien:LIEN-004:PE-1002:2026-12-01");
    expect(found?.text).toBe(
      'As of 2026-12-01, LIEN-004 is an active $185,000 judgment held by Ellery Glazing Ltd. against "Harbour Point Holdings" (no company ID), recorded 2025-01-14. ' +
      'The recorded debtor name "Harbour Point Holdings" resembles Harbor Point Holdings LLC and Harbor Point Holding Co. ' +
      "This is a possible match by name only, not a confirmed one, and needs review.");
    expect(found?.sources).toEqual([{ kind: "registry", file: "liens", row: 5, recordId: "LIEN-004" }]);
  });

  it("linked by a minority stake: a link only", () => {
    const text = texts(lienFacts(seed, "PE-1005", today))[1];
    expect(text).toContain("linked to the owner of Parcel E by recorded stakes that do not show common control");
    expect(text).toContain("This is a link only, not a claim on Parcel E.");
  });

  it("released, and later released", () => {
    expect(texts(lienFacts(seed, "PE-1003", today))).toEqual([
      "No active lien secured by Parcel C (PE-1003) or recorded against its current owner was found in these records as of 2026-12-01.",
      "As of 2026-12-01, LIEN-005 is a released $94,500 mechanics lien held by Kestrel Roofing Inc. against Foundry Lane Owner LLC, recorded 2024-02-12. " +
      "It was released on 2024-08-30 and is not an active claim. It is secured by Parcel C. The debtor is the owner of Parcel C.",
    ]);
    expect(texts(lienFacts(seed, "PE-1003", "2024-03-01"))[0]).toContain("is an active $94,500 mechanics lien");
    expect(texts(lienFacts(seed, "PE-1003", "2024-03-01"))[0]).toContain("It was released later, on 2024-08-30.");
  });

  it("admits when a bad record or an unknown owner could hide a lien", () => {
    expect(lienTexts("L-1,tax,City,T-1,Alder Owner LLC,,oops,active,2021-01-01,,I-1")).toEqual([
      "No active lien secured by Parcel One (P-1) or recorded against its current owner was found in these records as of 2026-12-01. " +
      "Some records could not be read or have problems, so this may be incomplete.",
    ]);
    expect(lienTexts(tinyLien("T-1,Alder Owner LLC", ""), {}, "2010-01-01")[1]).toContain("could not be checked as of 2010-01-01, because no owner is recorded");
  });

  it("separates a company's own liens from those of its affiliates", () => {
    const found = texts(companyLienFacts(seed, "C-001", today));
    expect(found[0]).toBe("No active lien recorded against Tannery Row Holdings LLC was found in these records as of 2026-12-01.");
    expect(found[1]).toContain("The lien is not recorded against Tannery Row Holdings LLC.");
    expect(texts(companyLienFacts(seed, "C-008", today)).map((t) => t.slice(18, 26))).toEqual(["LIEN-003", "LIEN-004"]);
  });
});

describe("document facts", () => {
  it("says what the document states, with its date and page", () => {
    expect(claimFacts(seed, "PE-1002", ["zoning"]).facts).toMatchObject([{
      id: "claim:B-zoning",
      text: 'The Municipal Zoning Disclosure dated 2026-07-14 (page 1) states that Parcel B (PE-1002) is in district MX-3: "The parcel is in the MX-3 Mixed Use district."',
      sources: [{ kind: "document", docId: "zoning-B", page: 1, quote: "The parcel is in the MX-3 Mixed Use district." }],
    }]);
    expect(texts(claimFacts(seed, "PE-1001", ["mitigation"]))[0]).toContain("outstanding as of that date");
    expect(texts(claimFacts(seed, "PE-1006", ["covenant"]))[0]).toContain("covenant COV-1 on Parcel F (PE-1006) prohibits multifamily residential");
    expect(texts(claimFacts(seed, "PE-1001", ["owner_statement"]))[0]).toContain("the owner's claim and not a registry record");
  });
});

describe("zoning conflict", () => {
  it("shows both sides with what each means for the use", () => {
    const { conflicts, facts } = zoningConflicts(seed, "PE-1002", ["multifamily_residential"], today);
    expect(conflicts).toEqual([{
      unresolved: true,
      topic: "Zoning of Parcel B (PE-1002), which changes whether multifamily residential is allowed",
      positions: [
        {
          text: "As of 2026-12-01, the registry zones Parcel B (PE-1002) as CG-2 General Commercial, since 2010-01-01 under ordinance ORD-2009-40. There, multifamily residential is prohibited.",
          citationIds: ["zoning:PE-1002:CG-2:2026-12-01", "district:CG-2:multifamily_residential:2026-12-01"],
        },
        {
          text: 'The Municipal Zoning Disclosure dated 2026-07-14 (page 1) states that Parcel B (PE-1002) is in district MX-3: "The parcel is in the MX-3 Mixed Use district." There, multifamily residential is allowed by right.',
          citationIds: ["claim:B-zoning", "district:MX-3:multifamily_residential:2026-12-01"],
        },
      ],
    }]);
    expect(facts.map((f) => f.id)).toEqual(expect.arrayContaining(conflicts[0]!.positions.flatMap((p) => p.citationIds)));
    expect(districtFact(seed, "MX-3", "multifamily_residential", today)?.fact.text)
      .toBe("As of 2026-12-01, the registry's use rules for MX-3 Mixed Use make multifamily residential allowed by right.");
  });

  it("says when the disagreement does not change the result", () => {
    expect(zoningConflicts(seed, "PE-1002", ["retail"], today).conflicts[0]?.topic).toContain("with the same result for retail");
  });

  it("is silent when they agree, or when the document came later than the date asked about", () => {
    expect(zoningConflicts(seed, "PE-1001", ["mixed_use"], today).conflicts).toEqual([]);
    expect(zoningConflicts(seed, "PE-1002", ["mixed_use"], "2026-07-13").conflicts).toEqual([]);
  });

  it("does not call a later rezoning a conflict", () => {
    const rezoned = withDocuments(buildEdited("zoning_assignments",
      "ZON-002,PE-1001,LI-1,2019-07-01,,ORD-2019-27", "ZON-002,PE-1001,LI-1,2019-07-01,2026-11-01,ORD-2019-27\nZON-099,PE-1001,CN-1,2026-11-01,,ORD-2026-01"));
    expect(zoningConflicts(rezoned, "PE-1001", ["retail"], today).conflicts).toEqual([]);
  });

  it("counts a document that states its district twice once", () => {
    const quote = "The parcel is in the MX-3 Mixed Use district.";
    const twice = ["X", "Y"].map((id) => ({ id, docId: "zoning-B", page: 1, parcelId: "PE-1002", quote, method: "rule" as const, kind: "zoning" as const, district: "MX-3" }));
    expect(zoningConflicts(withDocuments(build(seedFiles()), documents, twice), "PE-1002", [], today).conflicts).toHaveLength(1);
  });

  it("handles a district the registry does not know", () => {
    const quote = "The parcel is in the MX-3 Mixed Use district.";
    const built = withDocuments(build(seedFiles()), documents, [{ id: "X", docId: "zoning-B", page: 1, parcelId: "PE-1002", quote, method: "rule", kind: "zoning", district: "ZZ-9" }]);
    expect(zoningConflicts(built, "PE-1002", ["retail"], today).conflicts[0]?.positions[1]?.text).toContain("There, retail is not covered by any use rule on file");
  });
});

describe("owner's lien statement", () => {
  const withQuote = (quote: string, built = build(seedFiles())) => {
    const changed = documents.map((d) => (d.docId === "zoning-A" ? { ...d, pages: [d.pages[0]!, { page: 2, text: quote }] } : d));
    return withDocuments(built, changed, claims.map((c) => (c.id === "A-owner" ? { ...c, quote } : c)));
  };

  it("is contradicted by an affiliate's active lien", () => {
    const { conflicts } = lienStatementConflicts(seed, "PE-1001", today);
    expect(conflicts).toMatchObject([{
      topic: "Owner's statement about liens, Parcel A (PE-1001)",
      positions: [{ citationIds: ["claim:A-owner"] }, { citationIds: ["lien:LIEN-001:PE-1001:2026-12-01"] }],
    }]);
    expect(conflicts[0]?.positions[1]?.text).toContain("The lien registry contradicts this.");
    expect(conflicts[0]?.positions[1]?.text).toContain("not a claim on Parcel A");
  });

  it("is judged only on what it covers", () => {
    expect(lienStatementConflicts(withQuote("The owner states that the parcel has no liens."), "PE-1001", today).conflicts).toEqual([]);
    expect(lienStatementConflicts(withQuote("The owner states that one affiliated company has a mortgage."), "PE-1001", today).conflicts).toEqual([]);
  });

  it("is not contradicted by a lien released before it, and stays contradicted by one released after", () => {
    const released = (date: string) => withQuote(claims[1]!.quote,
      buildEdited("liens", "PE-1006,4200000,active,2023-06-15,,", `PE-1006,4200000,released,2023-06-15,${date},`));
    expect(lienStatementConflicts(released("2026-09-01"), "PE-1001", today).conflicts).toEqual([]);
    expect(lienStatementConflicts(released("2026-11-01"), "PE-1001", today).conflicts[0]?.positions[1]?.citationIds)
      .toEqual(["lien:LIEN-001:PE-1001:2026-09-30"]);
  });
});
