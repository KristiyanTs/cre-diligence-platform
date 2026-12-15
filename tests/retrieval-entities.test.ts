import { describe, expect, it } from "vitest";
import { findEntities } from "../src/retrieval/entities.ts";
import { build, seedFiles, tinyFiles } from "./helpers.ts";

const seed = build(seedFiles());
const parcels = (question: string) => findEntities(seed, question).parcels.map((p) => p.id);
const companies = (question: string) => findEntities(seed, question).companies.map((c) => c.id);

describe("parcels", () => {
  it.each([
    ["Who owns Parcel A?", ["PE-1001"]],
    ["who owns parcel a", ["PE-1001"]],
    ["Parcel A's liens", ["PE-1001"]],
    ["zoning of pe-1002", ["PE-1002"]],
    ["zoning of PE 1002, please", ["PE-1002"]],
    ["zoning of PE–1002", ["PE-1002"]],
    ["see inspection-PE-1001-2026", ["PE-1001"]],
    ["Who owns 18 Tannery Row?", ["PE-1001"]],
    ["Who owns 210 gantry ave.?", ["PE-1004"]],
    ["Compare parcels A, B and C", ["PE-1001", "PE-1002", "PE-1003"]],
    ["Compare Parcel B or Parcel A", ["PE-1002", "PE-1001"]],
    ["Parcel A (PE-1001)", ["PE-1001"]],
    ["Who owns parcels B to E?", ["PE-1002", "PE-1003", "PE-1004", "PE-1005"]],
    ["Parcels A through C", ["PE-1001", "PE-1002", "PE-1003"]],
    ["Parcels A-C zoning", ["PE-1001", "PE-1002", "PE-1003"]],
    ["PE-1001, 1002 and 1003", ["PE-1001", "PE-1002", "PE-1003"]],
    ["PE-1001 to 1003", ["PE-1001", "PE-1002", "PE-1003"]],
    ["PE-1004 through PE-1006", ["PE-1004", "PE-1005", "PE-1006"]],
    ["Compare Parcel A to Parcel D", ["PE-1001", "PE-1004"]],
    ["Who owns lot B?", ["PE-1002"]],
  ])("%s", (question, ids) => {
    expect(parcels(question)).toEqual(ids);
    expect(findEntities(seed, question).unknownParcels).toEqual([]);
  });

  it("returns the registry label", () => {
    expect(findEntities(seed, "pe-1001").parcels).toEqual([{ type: "parcel", id: "PE-1001", label: "Parcel A" }]);
  });

  it.each([
    ["What is the zoning of PE-9999?", "PE-9999"],
    ["What is the zoning of PE-10011?", "PE-10011"],
    ["What is the zoning of PE-100?", "PE-100"],
    ["What is the zoning of PE-1001-2?", "PE-1001-2"],
    ["What is the zoning of PE-1001B?", "PE-1001B"],
    ["Who owns Parcel Z?", "Parcel Z"],
    ["Who owns lot Z?", "Parcel Z"],
    ["Who owns parcel 7?", "Parcel 7"],
    ["Who owns 19 Tannery Row?", "19 Tannery Row"],
    ["Who owns 118 Tannery Row?", "118 Tannery Row"],
    ["Who owns 55 Nowhere Street?", "55 Nowhere Street"],
  ])("never replaces an unknown parcel with a near match: %s", (question, reference) => {
    expect(findEntities(seed, question)).toMatchObject({ parcels: [], unknownParcels: [reference] });
  });

  it("reports the unknown one beside a known one", () => {
    expect(findEntities(seed, "Compare Parcel A and Parcel Q")).toMatchObject({ parcels: [{ id: "PE-1001" }], unknownParcels: ["Parcel Q"] });
  });

  it.each(["Is the parcel a warehouse?", "What is on the parcel I want to buy?", "Is the parcel LI-1?", "Was it sold on 30 June 2019?"])(
    "sees no parcel name in: %s", (question) => {
      expect(findEntities(seed, question)).toMatchObject({ parcels: [], unknownParcels: [] });
    });

  it("does not depend on the seed's naming", () => {
    const tiny = build(tinyFiles());
    expect(findEntities(tiny, "Compare parcel one with P-2 and P-3")).toMatchObject({
      parcels: [{ id: "P-1" }, { id: "P-2" }], unknownParcels: ["P-3"],
    });
  });
});

describe("companies", () => {
  it.each([
    ["What does Tannery Row Holdings LLC own?", ["C-001"]],
    ["What does tannery row holdings own?", ["C-001"]],
    ["What does Larkspur Captial Partners own?", ["C-010"]],
    ["Harbor Point Holdings LLC's liens", ["C-002"]],
    ["Harbor Point Holding Co. liens", ["C-008"]],
    ["Harbour Pt. Holdings, L.L.C. liens", ["C-002"]],
    ["How are Stonemill Ventures LLC and Gantry Avenue Partners LLC linked?", ["C-005", "C-004"]],
  ])("%s", (question, ids) => expect(companies(question)).toEqual(ids));

  it("does not read an address as a company named after it", () => {
    expect(findEntities(seed, "Who owns 3 Millrace Court?")).toMatchObject({ parcels: [{ id: "PE-1005" }], companies: [] });
  });

  it("keeps every company an ambiguous misspelling could mean", () => {
    const tiny = build(tinyFiles({ companies: [["T-5", "Northfield Capital LLC"], ["T-6", "Northfeeld Capital LLC"]] }));
    expect(findEntities(tiny, "liens of Northfiald Capital").companies.map((c) => c.id)).toEqual(["T-5"]);
    expect(findEntities(tiny, "liens of Northfaeld Capital").companies.map((c) => c.id)).toEqual(["T-5", "T-6"]);
  });

  it("reports an unknown company but knows lien holders", () => {
    expect(findEntities(seed, "What does Bluefin Estates LLC own?").unknownCompanies).toEqual(["Bluefin Estates LLC"]);
    expect(findEntities(seed, "Does Bluefin Estates LLC own it?").unknownCompanies).toEqual(["Bluefin Estates LLC"]);
    expect(findEntities(seed, "Was Kestrel Roofing Inc. paid?")).toMatchObject({ unknownCompanies: [], lienReferences: ["Kestrel Roofing Inc."] });
  });

  it("finds an officer and the companies that list the name", () => {
    expect(findEntities(seed, "What does T. Vance run?")).toMatchObject({ officers: ["T. Vance"], companies: [{ id: "C-004" }, { id: "C-005" }] });
  });

  it("reports a lien ID and a district that are not on record", () => {
    expect(findEntities(seed, "Is LIEN-009 active?")).toMatchObject({ lienReferences: [], unknownLiens: ["LIEN-009"] });
    expect(findEntities(seed, "Is retail allowed in LI-2?")).toMatchObject({ districts: [], unknownDistricts: ["LI-2"] });
    expect(findEntities(seed, "Was solvent found at probe SG-1?").unknownDistricts).toEqual([]);
  });

  it("finds lien IDs and districts", () => {
    expect(findEntities(seed, "Is lien-003 relevant in CG-2?")).toMatchObject({ lienReferences: ["LIEN-003"], districts: ["CG-2"] });
  });
});
