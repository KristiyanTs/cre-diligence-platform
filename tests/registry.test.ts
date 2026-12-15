import { describe, expect, it } from "vitest";
import { nameDifference, normalizeCompanyName } from "../src/core/company-names.ts";
import { parseRegistries, recordsAfter } from "../src/core/registry.ts";
import { build, seedFiles, tinyFiles } from "./helpers.ts";

const goodLien = "L-1,tax,City,T-1,Alder Owner LLC,P-1,100,active,2024-01-01,,I-1";

describe("parsing", () => {
  it("loads the seed data and reports nothing", () => {
    expect(build(seedFiles()).issues).toEqual([]);
  });

  it.each([
    ["an impossible date", "L-2,tax,City,T-1,Alder Owner LLC,P-1,100,active,2024-13-01,,I-2", /recorded_date/],
    ["a currency symbol", 'L-2,tax,City,T-1,Alder Owner LLC,P-1,"$1,000",active,2024-01-01,,I-2', /amount_usd/],
    ["a thousands separator", 'L-2,tax,City,T-1,Alder Owner LLC,P-1,"1,200",active,2024-01-01,,I-2', /amount_usd/],
    ["an unquoted comma", "L-2,tax,City,T-1,Alder Owner, LLC,P-1,100,active,2024-01-01,,I-2", /expected 11 columns, found 12/],
    ["too few columns", "L-2,tax,City,T-1,Alder Owner LLC,P-1,100,active,2024-01-01,", /expected 11 columns, found 10/],
    ["a release with no date", "L-2,tax,City,T-1,Alder Owner LLC,P-1,100,released,2024-01-01,,I-2", /disagree/],
    ["an active status and a release date", "L-2,tax,City,T-1,Alder Owner LLC,P-1,100,active,2024-01-01,2025-01-01,I-2", /disagree/],
    ["a release before recording", "L-2,tax,City,T-1,Alder Owner LLC,P-1,100,released,2024-01-01,2023-01-01,I-2", /before recorded_date/],
  ])("reports a row with %s and keeps the rest", (_name, badRow, message) => {
    const result = parseRegistries(tinyFiles({ liens: [badRow, goodLien] }));
    expect(result.liens.map((l) => l.lien_id)).toEqual(["L-0", "L-1"]);
    expect(result.issues).toEqual([{ file: "liens", row: 3, recordId: "L-2", message: expect.stringMatching(message) }]);
  });

  it("keeps the first of two records with the same ID", () => {
    const result = parseRegistries(tinyFiles({ liens: [goodLien, goodLien.replace(",100,", ",999,")] }));
    expect(result.liens.find((l) => l.lien_id === "L-1")?.amount_usd).toBe(100);
    expect(result.issues).toMatchObject([{ row: 4, recordId: "L-1", message: expect.stringContaining("duplicate ID") }]);
  });

  it.each([
    ["reversed dates", "R-1,T-2,T-1,60,2021-01-01,2020-01-01"], ["0%", "R-1,T-2,T-1,0,2020-01-01,"],
    ["101%", "R-1,T-2,T-1,101,2020-01-01,"], ["a percent sign", "R-1,T-2,T-1,60%,2020-01-01,"],
  ])("rejects a holding with %s", (_name, row) => {
    expect(parseRegistries(tinyFiles({ relationships: [row] })).issues).toMatchObject([{ file: "company_relationships", recordId: "R-1" }]);
  });

  type RawRule = Record<string, unknown> & { uses: Record<string, string> };
  it.each([
    ["a misspelled valid_to", (r: RawRule) => { r.validTo = r.valid_to; delete r.valid_to; }],
    ["an unknown permission", (r: RawRule) => { r.uses.mixed_use = "Prohibited"; }],
    ["a misspelled use", (r: RawRule) => { r.uses["Mixed_use "] = "prohibited"; }],
    ["a missing use", (r: RawRule) => { delete r.uses.mixed_use; }],
  ])("rejects a use rule with %s", (_name, change) => {
    const files = tinyFiles();
    const rules = JSON.parse(files.permitted_uses);
    change(rules[0]);
    const result = parseRegistries({ ...files, permitted_uses: JSON.stringify(rules) });
    expect(result.permitted_uses).toEqual([]);
    expect(result.issues[0]).toMatchObject({ file: "permitted_uses", recordId: "U-1" });
  });

  it("refuses an unreadable file instead of treating it as empty", () => {
    expect(() => parseRegistries({ ...tinyFiles(), liens: "" })).toThrow(/Cannot read registry "liens"/);
    expect(() => parseRegistries({ ...tinyFiles(), liens: "lien_id,holder\n" })).toThrow(/missing columns/);
    expect(() => parseRegistries({ ...tinyFiles(), companies: "{" })).toThrow(/Cannot read registry "companies"/);
  });

  it("reports a file that has a header and no records", () => {
    const files = tinyFiles();
    const result = parseRegistries({ ...files, liens: files.liens.split("\n")[0]! });
    expect(result.issues).toEqual([{ file: "liens", row: 0, recordId: null, message: "file has no records" }]);
  });

  it("accepts a byte-order mark, Windows line endings and blank lines", () => {
    const files = tinyFiles({ liens: ["", goodLien] });
    const result = parseRegistries({ ...files, liens: "﻿" + files.liens.replaceAll("\n", "\r\n") });
    expect(result.issues).toEqual([]);
    expect(result.liens.map((l) => l.lien_id)).toEqual(["L-0", "L-1"]);
  });
});

describe("records dated after the extract", () => {
  it("reports each, and none on or before that day", () => {
    const parsed = parseRegistries(tinyFiles({
      ownership: ["O-1,P-1,T-1,Alder Owner LLC,2026-12-01,,2026-12-01,D-1", "O-2,P-2,T-3,Cedar Sister LLC,2026-12-02,,2026-12-02,D-2"],
      liens: ["L-1,tax,City,T-1,Alder Owner LLC,,100,active,2026-12-05,,I-1", "L-2,tax,City,T-1,Alder Owner LLC,,100,released,2021-01-01,2027-01-01,I-2"],
    }));
    expect(recordsAfter(parsed, "2026-12-01")).toMatchObject([
      { file: "ownership", recordId: "O-2", message: expect.stringContaining("dated 2026-12-02") },
      { file: "liens", recordId: "L-1", message: expect.stringContaining("dated 2026-12-05") },
      { file: "liens", recordId: "L-2", message: expect.stringContaining("dated 2027-01-01") },
    ]);
  });
});

describe("company names", () => {
  it.each([
    ["Harbour Pt. Holdings, L.L.C.", "Harbour Point Holdings LLC"], ["Acme Corp", "Acme Corporation"],
    ["Acme Ltd", "Acme Limited"], ["Acme L L C", "Acme Limited Liability Company"], ["The Acme Co.", "Acme Company"],
    ["Smith & Sons Inc", "Smith and Sons Incorporated"], ["St. Mary Trust", "Saint Mary Trust"],
  ])("normalizes %s and %s to the same name", (a, b) => {
    expect(normalizeCompanyName(a)).toBe(normalizeCompanyName(b));
  });

  it.each([
    ["Harbour Point Holdings", "Harbor Point Holdings LLC", 1],
    ["Oak Holdings LLC", "Oak Holdings II LLC", null],
    ["Northgate Property Fund II", "Northgate Property Fund III", null],
    ["Larkspur Industrial Group LLC", "Larkspur Capital Partners LP", null],
    ["Помагач ООД", "東京不動産", null],
    ["...", "---", null],
  ])("compares %s with %s", (a, b, expected) => {
    expect(nameDifference(a, b)).toBe(expected);
  });
});
