import { describe, expect, it } from "vitest";
import type { DocumentClaim, SourceDocument } from "../src/core/documents.ts";
import { addDocuments } from "../src/core/graph.ts";
import {
  claimsAbout, companyLink, controlOf, liensForParcel, ownersOn, permissionIn, QueryInputError, subgraph, zoningOn, zoningTimeline,
} from "../src/core/queries.ts";
import { build, buildEdited, seedFiles, tinyFiles, today } from "./helpers.ts";

const seed = build(seedFiles());
const steps = (path: { parentId: string; childId: string; percent: number }[] | null) =>
  path?.map((h) => `${h.parentId} ${h.percent}% ${h.childId}`);

describe("graph construction", () => {
  it("records where every fact came from", () => {
    seed.graph.forEachEdge((id, e) => expect(e.source.kind, id).toBe("registry"));
    expect(seed.graph.getEdgeAttribute("zoned:ZON-002", "source"))
      .toEqual({ kind: "registry", file: "zoning_assignments", row: 3, recordId: "ZON-002" });
    expect(seed.graph.getNodeAttributes("lien:LIEN-001"))
      .toMatchObject({ amountUsd: 4200000, lienType: "mortgage", holder: "First Ellery Bank", instrumentRef: "INS-2023-0611" });
  });

  it.each([
    ["parcel", { ownership: ["O-1,P-9,T-1,Alder Owner LLC,2020-01-01,,2020-01-02,D-1"] }, "ownership", "unknown parcel P-9"],
    ["company", { ownership: ["O-1,P-1,T-99,Nobody LLC,2020-01-01,,2020-01-02,D-1"] }, "ownership", "unknown company T-99"],
    ["company", { relationships: ["R-1,T-99,T-1,60,2020-01-01,"] }, "company_relationships", "unknown company T-99"],
    ["company", { relationships: ["R-1,T-1,T-99,60,2020-01-01,"] }, "company_relationships", "unknown company T-99"],
    ["parcel", { zoning: ["Z-1,P-9,D-1,2012-01-01,,X-1"] }, "zoning_assignments", "unknown parcel P-9"],
    ["district", { zoning: ["Z-1,P-1,D-9,2012-01-01,,X-1"] }, "zoning_assignments", "unknown district D-9"],
    ["parcel", { liens: ["L-1,tax,City,T-1,Alder Owner LLC,P-9,100,active,2021-01-01,,I-1"] }, "liens", "unknown parcel P-9"],
    ["company", { liens: ["L-1,tax,City,T-99,Alder Owner LLC,P-1,100,active,2021-01-01,,I-1"] }, "liens", "unknown company T-99"],
  ] as const)("reports an unknown %s and invents no node", (type, rows, file, message) => {
    const built = build(tinyFiles(rows as never));
    expect(built.issues).toMatchObject([{ file, message }]);
    expect(built.graph.hasNode(`${type}:${message.split(" ").at(-1)}`)).toBe(false);
  });

  it("keeps apart IDs shared by different registries", () => {
    const files = tinyFiles({ relationships: ["O-1,T-2,T-1,100,2020-01-01,"], zoning: ["O-1,P-1,T-1,2012-01-01,,X-1"] });
    const built = build({ ...files, permitted_uses: files.permitted_uses.replace('"D-1"', '"T-1"') });
    expect(zoningOn(built, "P-1", today).data).toMatchObject([{ district: "T-1" }]);
    expect(ownersOn(built, "P-1", today).data).toMatchObject([{ companyId: "T-1", name: "Alder Owner LLC" }]);
  });

  it("reports a company ID whose recorded name does not fit", () => {
    const built = build(tinyFiles({ ownership: ["O-1,P-1,T-1,Zephyr Realty LLC,2020-01-01,,2020-01-02,D-1"] }));
    expect(ownersOn(built, "P-1", today).gaps[0]?.message).toContain("does not resemble T-1");
  });
});

describe("ownership", () => {
  it("Parcel A: finds today's owner and its parent (Q02)", () => {
    const owners = ownersOn(seed, "PE-1001", today);
    expect(owners.data).toMatchObject([{ companyId: "C-001", name: "Tannery Row Holdings LLC", since: "2018-06-01" }]);
    expect(owners.evidence).toEqual({ nodes: ["parcel:PE-1001", "company:C-001"], edges: ["owned:OWN-002"] });
    const control = controlOf(seed, "C-001", today);
    expect(control.data).toMatchObject({ status: "controlled", topCompanyId: "C-010", unrecordedPercent: 0 });
    expect(steps(control.data.path)).toEqual(["C-010 100% C-001"]);
  });

  it("changes owner on the exact transfer date", () => {
    expect(ownersOn(seed, "PE-1001", "2018-05-31").data[0]?.companyId).toBe("C-011");
    expect(ownersOn(seed, "PE-1001", "2018-06-01").data[0]?.companyId).toBe("C-001");
  });

  it("Parcel B: the deed's spelling resolves to the registered company", () => {
    expect(ownersOn(seed, "PE-1002", today).data).toMatchObject([{ companyId: "C-002", nameAsRecorded: "Harbour Pt. Holdings, L.L.C." }]);
    expect(seed.graph.target("alias:ownership/OWN-003")).toBe("company:C-002");
  });

  it("returns both owners when records overlap, and says so", () => {
    const built = build(tinyFiles({ ownership: [
      "O-1,P-1,T-1,Alder Owner LLC,2020-01-01,,2020-01-02,D-1", "O-2,P-1,T-3,Cedar Sister LLC,2022-01-01,,2022-01-02,D-2",
    ] }));
    const owners = ownersOn(built, "P-1", today);
    expect(owners.data.map((o) => o.companyId)).toEqual(["T-1", "T-3"]);
    expect(owners.gaps).toMatchObject([{ recordId: "O-2", message: "dates overlap with O-1" }]);
  });
});

describe("control", () => {
  const control = (...relationships: string[]) => controlOf(build(tinyFiles({ relationships })), "T-1", today);

  it.each([[40, "independent", null], [50, "independent", null], [50.1, "controlled", "T-2"]])(
    "a single %d%% holder leaves the company %s", (percent, status, top) => {
      const { data } = control(`R-1,T-2,T-1,${percent},2020-01-01,`);
      expect(data).toMatchObject({ status, topCompanyId: top, directOwners: [{ parentId: "T-2", percent }] });
      expect(data.unrecordedPercent).toBeCloseTo(100 - percent);
    });

  it("adds up several records for the same holder", () => {
    const { data, evidence } = control("R-1,T-2,T-1,30,2020-01-01,", "R-2,T-2,T-1,30,2021-01-01,");
    expect(data).toMatchObject({ status: "controlled", topCompanyId: "T-2" });
    expect(steps(data.path)).toEqual(["T-2 60% T-1"]);
    expect(evidence.edges.sort()).toEqual(["holds:R-1", "holds:R-2"]);
  });

  it("adds a stake held through a controlled company", () => {
    const { data, evidence } = control("R-1,T-2,T-1,30,2020-01-01,", "R-2,T-2,T-3,100,2020-01-01,", "R-3,T-3,T-1,30,2020-01-01,");
    expect(data).toMatchObject({ status: "controlled", topCompanyId: "T-2" });
    expect(evidence.edges).toEqual(expect.arrayContaining(["holds:R-1", "holds:R-3"]));
  });

  it("follows the chain to the top", () => {
    const { data } = control("R-1,T-2,T-1,60,2020-01-01,", "R-2,T-3,T-2,70,2020-01-01,");
    expect(data.topCompanyId).toBe("T-3");
    expect(steps(data.path)).toEqual(["T-2 60% T-1", "T-3 70% T-2"]);
  });

  it("names no top company when two companies own each other", () => {
    const { data } = control("R-1,T-2,T-1,60,2020-01-01,", "R-2,T-1,T-2,55,2020-01-01,");
    expect(data).toMatchObject({ status: "circular", topCompanyId: null });
    expect(steps(data.path)?.sort()).toEqual(["T-1 55% T-2", "T-2 60% T-1"]);
  });

  it("reports two controlling owners as contradictory", () => {
    const { data, gaps } = control("R-1,T-2,T-1,60,2020-01-01,", "R-2,T-3,T-1,60,2021-01-01,");
    expect(data).toMatchObject({ status: "contradictory", topCompanyId: null });
    expect(gaps).toMatchObject([{ recordId: "R-2", message: "recorded owners of T-1 add up to 120%" }]);
  });

  it("passes on a holding that could not be read", () => {
    const result = controlOf(buildEdited("company_relationships", "C-010,C-001,100", "C-010,C-001,100%"), "C-001", today);
    expect(result.data.status).toBe("independent");
    expect(result.gaps).toMatchObject([{ file: "company_relationships", recordId: "REL-001" }]);
  });

  it("separates common control from a minority link", () => {
    const link = (percent: number) => companyLink(build(tinyFiles({
      relationships: ["R-1,T-2,T-1,100,2020-01-01,", `R-2,T-2,T-3,${percent},2020-01-01,`],
    })), "T-1", "T-3", today).data;
    expect(link(50).controlPath).toBeNull();
    expect(steps(link(50).anyPath)).toEqual(["T-2 100% T-1", "T-2 50% T-3"]);
    expect(steps(link(51).controlPath)).toEqual(["T-2 100% T-1", "T-2 51% T-3"]);
  });
});

describe("zoning", () => {
  it("Parcel A: switches district on the rezoning date (Q03)", () => {
    expect(zoningOn(seed, "PE-1001", "2019-06-30").data).toEqual([{ district: "CG-2", since: "2004-03-01", ordinanceRef: "ORD-2004-11" }]);
    expect(zoningOn(seed, "PE-1001", "2019-07-01").data).toEqual([{ district: "LI-1", since: "2019-07-01", ordinanceRef: "ORD-2019-27" }]);
  });

  it("Parcel A: gives the full mixed-use history with its evidence (Q01)", () => {
    const { data, evidence } = zoningTimeline(seed, "PE-1001", "mixed_use");
    expect(data).toEqual([
      { from: "2004-03-01", to: "2012-01-01", district: "CG-2", permission: "conditional", edges: ["zoned:ZON-001", "permits:USE-CG2-2004:mixed_use"] },
      { from: "2012-01-01", to: "2019-07-01", district: "CG-2", permission: "by_right", edges: ["zoned:ZON-001", "permits:USE-CG2-2012:mixed_use"] },
      { from: "2019-07-01", to: null, district: "LI-1", permission: "prohibited", edges: ["zoned:ZON-002", "permits:USE-LI1-2004:mixed_use"] },
    ]);
    expect(subgraph(seed, evidence).edges).toHaveLength(5);
  });

  it("gives the same timeline whatever the row order", () => {
    const files = seedFiles();
    const [header, ...rows] = files.zoning_assignments.trim().split("\n");
    const reversed = build({
      ...files, zoning_assignments: [header, ...rows.reverse()].join("\n"),
      permitted_uses: JSON.stringify(JSON.parse(files.permitted_uses).reverse()),
    });
    expect(reversed.issues).toEqual([]);
    expect(zoningTimeline(reversed, "PE-1001", "mixed_use").data).toEqual(zoningTimeline(seed, "PE-1001", "mixed_use").data);
  });

  it("answers for a district the parcel is not registered in (Q05)", () => {
    expect(permissionIn(seed, "CG-2", "multifamily_residential", today).data).toBe("prohibited");
    expect(permissionIn(seed, "MX-3", "multifamily_residential", today).data).toBe("by_right");
  });

  it("separates a missing rule from contradictory rules", () => {
    const files = tinyFiles({ zoning: ["Z-1,P-1,D-1,2005-01-01,,X-1"] });
    const periods = (built: ReturnType<typeof build>) => zoningTimeline(built, "P-1", "mixed_use").data.map((p) => [p.from, p.to, p.permission]);
    expect(periods(build(files))).toEqual([
      ["2005-01-01", "2010-01-01", "no_rule"], ["2010-01-01", "2020-01-01", "by_right"], ["2020-01-01", null, "no_rule"],
    ]);
    const [rule] = JSON.parse(files.permitted_uses);
    const second = { ...rule, rule_id: "U-2", uses: { ...rule.uses, mixed_use: "prohibited" } };
    const built = build({ ...files, permitted_uses: JSON.stringify([rule, second]) });
    expect(periods(built)[1]).toEqual(["2010-01-01", "2020-01-01", "contradictory"]);
    expect(zoningTimeline(built, "P-1", "mixed_use").gaps[0]).toMatchObject({ recordId: "U-2", message: "dates overlap with U-1:mixed_use" });
  });
});

describe("liens", () => {
  const liens = (rows: Parameters<typeof tinyFiles>[0], date = today) => liensForParcel(build(tinyFiles(rows)), "P-1", date);
  const summary = (result: ReturnType<typeof liensForParcel>) => result.data.map((l) => [l.lienId, ...l.relations.map((r) => r.type)]);

  it("Parcel A: finds the sister company's mortgage and the path to it (Q04)", () => {
    const { data, gaps, evidence } = liensForParcel(seed, "PE-1001", today);
    expect(gaps).toEqual([]);
    expect(data).toMatchObject([{ lienId: "LIEN-001", active: true, amountUsd: 4200000, securedParcelIds: ["PE-1006"], relations: [{ type: "affiliate", companyId: "C-007" }] }]);
    const [relation] = data[0]!.relations;
    expect(relation?.type === "affiliate" && steps(relation.path)).toEqual(["C-010 100% C-001", "C-010 80% C-009", "C-009 100% C-007"]);
    expect(evidence.edges).toEqual(expect.arrayContaining(["owned:OWN-002", "holds:REL-001", "holds:REL-002", "holds:REL-003", "debtor:LIEN-001", "secured:LIEN-001"]));
  });

  it("still finds it when the parent's 80% is split over two records", () => {
    const built = buildEdited("company_relationships", "REL-002,C-010,C-009,80,2016-02-01,", "REL-002,C-010,C-009,40,2016-02-01,\nREL-902,C-010,C-009,40,2016-02-01,");
    expect(summary(liensForParcel(built, "PE-1001", today))).toEqual([["LIEN-001", "affiliate"]]);
  });

  it("Parcel B: confirms one lien, flags one, leaves out the other company (Q06)", () => {
    const { data } = liensForParcel(seed, "PE-1002", today);
    expect(seed.graph.hasNode("lien:LIEN-003")).toBe(true);
    expect(data).toMatchObject([
      { lienId: "LIEN-002", amountUsd: 2750000, relations: [{ type: "secured_by_parcel" }, { type: "owner" }] },
      { lienId: "LIEN-004", amountUsd: 185000, relations: [{ type: "possible_match", candidateCompanyIds: ["C-002", "C-008"] }] },
    ]);
  });

  it("lists a lien on the owner that is not secured by any parcel", () => {
    expect(summary(liens({ liens: ["L-1,judgment,Bank,T-1,Alder Owner LLC,,100,active,2021-01-01,,I-1"] }))).toEqual([["L-1", "owner"]]);
  });

  it("covers every co-owner", () => {
    expect(summary(liens({
      ownership: ["O-1,P-1,T-1,Alder Owner LLC,2020-01-01,,2020-01-02,D-1", "O-2,P-1,T-3,Cedar Sister LLC,2020-01-01,,2020-01-02,D-1"],
      liens: ["L-1,judgment,Bank,T-3,Cedar Sister LLC,,100,active,2021-01-01,,I-1"],
    }))).toEqual([["L-1", "owner"]]);
  });

  it("lists a lien recorded against a former owner while it held the parcel", () => {
    const ownership = ["O-1,P-1,T-3,Cedar Sister LLC,2015-01-01,2020-01-01,2015-01-02,D-0", "O-2,P-1,T-1,Alder Owner LLC,2020-01-01,,2020-01-02,D-1"];
    const on = (recorded: string) => summary(liens({ ownership, liens: [`L-1,judgment,Bank,T-3,Cedar Sister LLC,,100,active,${recorded},,I-1`] }));
    expect(on("2019-12-31")).toEqual([["L-1", "former_owner"]]);
    expect(on("2020-01-01")).toEqual([]);
  });

  it("leaves out a lien recorded after the chosen date", () => {
    expect(liensForParcel(seed, "PE-1001", "2023-06-14").data).toEqual([]);
    expect(liensForParcel(seed, "PE-1001", "2023-06-15").data).toHaveLength(1);
  });

  it("drops an affiliate from the date it was sold", () => {
    const rows = {
      relationships: ["R-1,T-2,T-1,100,2020-01-01,", "R-2,T-2,T-3,100,2020-01-01,2023-01-01"],
      liens: ["L-1,tax,City,T-3,Cedar Sister LLC,,100,active,2021-01-01,,I-1"],
    };
    expect(summary(liens(rows, "2022-12-31"))).toEqual([["L-1", "affiliate"]]);
    expect(summary(liens(rows, "2023-01-01"))).toEqual([]);
  });

  it("marks a lien inactive from its release date", () => {
    const rows = { liens: ["L-1,tax,City,T-1,Alder Owner LLC,P-1,100,released,2021-01-01,2022-01-01,I-1"] };
    expect(liens(rows, "2021-12-31").data[0]?.active).toBe(true);
    expect(liens(rows, "2022-01-01").data[0]?.active).toBe(false);
  });

  it("flags a lien whose ID names one company and whose text names the owner", () => {
    const built = buildEdited("liens", "C-002,Harbor Point Holdings LLC,PE-1002", "C-008,Harbor Point Holdings LLC,");
    const { data, gaps } = liensForParcel(built, "PE-1002", today);
    expect(data[0]).toMatchObject({ lienId: "LIEN-002", relations: [{ type: "possible_match", candidateCompanyIds: ["C-002"] }] });
    expect(gaps[0]).toMatchObject({ recordId: "LIEN-002", message: expect.stringContaining("fits C-002 better") });
  });

  it("matches a debtor without an ID against spellings used on deeds", () => {
    const { data } = liens({
      ownership: ["O-1,P-1,T-1,Zephyr Realty LLC,2020-01-01,,2020-01-02,D-1"],
      liens: ["L-1,tax,City,,Zephyr Realty Limited,,100,active,2021-01-01,,I-1"],
    });
    expect(data).toMatchObject([{ lienId: "L-1", relations: [{ type: "possible_match", candidateCompanyIds: ["T-1"] }] }]);
  });

  it("keeps numbered companies apart when the debtor has no ID, and reports no match", () => {
    const { data, gaps } = liens({
      companies: [["T-5", "Oak Fund III LLC"]], ownership: ["O-1,P-1,T-5,Oak Fund III LLC,2020-01-01,,2020-01-02,D-1"],
      liens: ["L-1,tax,City,,Oak Fund II LLC,,100,active,2021-01-01,,I-1"],
    });
    expect(data).toEqual([]);
    expect(gaps).toMatchObject([{ recordId: "L-1", message: expect.stringContaining("matches no known company") }]);
  });

  it.each([
    ["liens", { liens: ["L-1,tax,City,T-1,Alder Owner LLC,P-1,oops,active,2021-01-01,,I-1"] }],
    ["ownership", { ownership: ["O-1,P-1,T-1,Alder Owner LLC,oops,,2020-01-02,D-1"] }],
    ["company_relationships", { relationships: ["R-1,T-2,T-1,oops,2020-01-01,"] }],
    ["companies", { companies: [["", "Nameless LLC"]] as [string, string][] }],
  ] as const)("passes on a problem in %s", (file, rows) => {
    expect(liens(rows as never).gaps.map((g) => g.file)).toContain(file);
  });

  it("handles two companies that own each other", () => {
    expect(summary(liens({
      relationships: ["R-1,T-2,T-1,60,2020-01-01,", "R-2,T-1,T-2,55,2020-01-01,"],
      liens: ["L-1,tax,City,T-2,Birch Parent LP,,100,active,2021-01-01,,I-1"],
    }))).toEqual([["L-1", "affiliate"]]);
  });
});

describe("invalid questions", () => {
  it.each(["12/01/2026", "garbage", "2026-02-30", ""])("refuses the date %j", (date) => {
    for (const query of [ownersOn, zoningOn, liensForParcel]) expect(() => query(seed, "PE-1002", date)).toThrow(QueryInputError);
    expect(() => controlOf(seed, "C-001", date)).toThrow(QueryInputError);
    expect(() => companyLink(seed, "C-001", "C-002", date)).toThrow(QueryInputError);
    expect(() => permissionIn(seed, "CG-2", "office", date)).toThrow(QueryInputError);
  });

  it("refuses an unknown parcel instead of returning an empty result", () => {
    expect(() => liensForParcel(seed, "PE-9999", today)).toThrow("Unknown parcel: PE-9999");
    expect(() => zoningOn(seed, "C-001", today)).toThrow("Unknown parcel: C-001");
  });
});

describe("documents", () => {
  const document: SourceDocument = {
    docId: "doc-1", title: "Zoning Disclosure", issuer: "City", issuedOn: "2026-07-14", parcelId: "P-1",
    pages: [{ page: 1, text: "Parcel P-1 is in the\nD-1 district. Residential use is prohibited." }],
  };
  const base = { docId: "doc-1", page: 1, parcelId: "P-1", method: "rule" as const };
  const add = (...claims: DocumentClaim[]) => {
    const built = build(tinyFiles());
    addDocuments(built, [document], claims);
    return built;
  };

  it("adds a document's zoning without changing the registry's answer", () => {
    const built = add({ ...base, id: "c1", kind: "zoning", district: "D-1", quote: "is in the D-1 district" });
    expect(zoningOn(built, "P-1", today).data).toEqual([]);
    const { data, evidence } = claimsAbout(built, "P-1");
    expect(data).toMatchObject([{ kind: "zoning", district: "D-1", issuedOn: "2026-07-14" }]);
    expect(evidence.edges).toEqual(expect.arrayContaining(["about:c1", "states:c1", "states-zoning:c1"]));
  });

  it.each([
    ["a quote that is not on the page", { quote: "Residential use is permitted" }, "quote not found"],
    ["an empty quote", { quote: " " }, "quote not found"],
    ["the wrong page", { page: 2 }, "quote not found"],
    ["an unknown document", { docId: "doc-9" }, "quote not found"],
    ["an unknown parcel", { parcelId: "P-9" }, "unknown parcel P-9"],
  ])("rejects a claim with %s", (_name, change, message) => {
    const built = add({ ...base, id: "c1", kind: "finding", summary: "x", quote: "Residential use is prohibited.", ...change });
    expect(built.graph.hasNode("claim:c1")).toBe(false);
    expect(claimsAbout(built, "P-1").gaps[0]?.message).toContain(message);
  });

  it("labels each claim with a short quote, so two of a kind can be told apart", () => {
    const { graph } = add(
      { ...base, id: "c1", kind: "finding", summary: "x", quote: "Parcel P-1 is in the D-1 district. Residential use is prohibited." },
      { ...base, id: "c2", kind: "finding", summary: "x", quote: "Residential use is prohibited." });
    expect(graph.getNodeAttribute("claim:c1", "label")).toBe('finding: "Parcel P-1 is in the D-1 district. Residential use..."');
    expect(graph.getNodeAttribute("claim:c2", "label")).toBe('finding: "Residential use is prohibited."');
  });

  it("reports a document whose header names an unknown parcel", () => {
    const built = build(tinyFiles());
    addDocuments(built, [{ ...document, parcelId: "P9" }], []);
    expect(built.issues).toMatchObject([{ file: "documents", recordId: "doc-1", message: expect.stringContaining('"P9", which is not in the parcel registry') }]);
  });

  it("links a covenant to the uses it prohibits", () => {
    const built = add({ ...base, id: "c1", kind: "covenant", instrumentRef: "COV-1", prohibitedUses: ["mixed_use"], quote: "Residential use is prohibited." });
    expect(built.graph.target("prohibits:c1:mixed_use")).toBe("use:mixed_use");
  });
});
