import { describe, expect, it } from "vitest";
import { unsupportedValues, valuesIn } from "../src/synthesis/values.ts";

const unsupported = (claim: string, evidence: string) => unsupportedValues(valuesIn(claim), valuesIn(evidence));

describe("values", () => {
  it.each([
    ["1 July 2019", "2019-07-01"], ["July 1st, 2019", "2019-07-01"], ["07/01/2019", "2019-07-01"], ["July 2019", "2019-07-01"],
    ["in 2019", "2019-07-01"], ["on 30 June", "2019-06-30"], ["4 August 2026", "carried out on 4 and 5 August 2026"],
    ["$4.2 million", "$4,200,000"], ["$128.4K", "128400"], ["4,200,000 dollars", "$4,200,000"], ["40 percent", "40%"],
    ["CG‑2", "CG-2"], ["CG2", "CG-2"], ["ORD-2019-27", "under ordinance ORD-2019-27"],
  ])("%s is found in %s", (claim, evidence) => {
    expect(unsupported(claim, evidence)).toEqual([]);
  });

  it.each([
    ["2 July 2019", "2019-07-01", "date 2019-07-02"], ["1 July 2019", "July 2019", "date 2019-07-01"], ["in 2018", "2019-07-01", "date 2018"],
    ["2004-2012", "2004-03-01", "date 2012"], ["on 29 June", "2019-06-30", "date --06-29"], ["$4.3 million", "$4,200,000", "amount 4,300,000"],
    ["4,300,000", "$4,200,000", "amount 4,300,000"], ["60%", "40%", "percentage 60%"], ["MX-3", "CG-2", "ID or code MX3"],
    ["2019", "ORD-2019-27", "date 2019"],
  ])("%s is not found in %s", (claim, evidence, expected) => {
    expect(unsupported(claim, evidence)).toEqual([expected]);
  });

  it("reads no value from ordinary words and small numbers", () => {
    expect(unsupported("3 of 4 may need 5 m of pipe by Q3", "")).toEqual([]);
  });
});
