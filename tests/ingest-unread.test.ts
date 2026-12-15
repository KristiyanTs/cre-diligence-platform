import { describe, expect, it } from "vitest";
import type { SourceDocument } from "../src/core/documents.ts";
import { extractWithRules } from "../src/ingest/extract-with-rules.ts";
import { readDetails } from "../src/ingest/read-details.ts";
import { unreadStatements } from "../src/ingest/unread-statements.ts";
import { parcelRisks } from "../src/retrieval/risks.ts";
import { build, seedFiles, today } from "./helpers.ts";
import { withDocuments } from "./retrieval-fixtures.ts";

const parcels = [{ id: "PE-1004", address: "210 Gantry Avenue" }, { id: "PE-1005", address: "3 Millrace Court" }];
const document = (text: string, parcelId: string | null = "PE-1005"): SourceDocument =>
  ({ docId: "letter", title: "Letter", issuer: "Office", issuedOn: "2026-02-03", parcelId, pages: [{ page: 1, text }] });
const unread = (text: string, parcelId: string | null = "PE-1005") => {
  const documents = [document(text, parcelId)];
  return unreadStatements(documents, extractWithRules(documents)).map((c) => [c.kind === "unread" && c.topic, c.quote]);
};

describe("details of a document without a page header", () => {
  it.each([
    ["a date on its own line and a short address", "Planning Office\nFebruary 3, 2026\nSubject: 3 Millrace Ct., your inquiry of January 12, 2026", "2026-02-03", "PE-1005"],
    ["a labelled date beside the date of a visit", "Survey\nReport date: 14 May 2026\nVisited on 2 May 2026\nParcel PE-1004", "2026-05-14", "PE-1004"],
  ])("reads %s", (_name, page, issuedOn, parcelId) => {
    expect(readDetails([page], parcels)).toMatchObject({ issuedOn, parcelId });
  });

  it("takes the issuer only from a line that names it", () => {
    expect(readDetails(["Survey\nPrepared by: Marsh and Oakes\nDated 2026-05-14"], parcels)).toMatchObject({ title: "Survey", issuer: "Marsh and Oakes" });
    expect(readDetails(["Survey\nDated 2026-05-14"], parcels)!.issuer).toBe("an issuer the app could not read");
  });

  it("does not choose between two parcels, or between two dates", () => {
    expect(readDetails(["Survey\nDated 2026-05-14\nPE-1004 and 3 Millrace Court"], parcels)!.parcelId).toBeNull();
    expect(readDetails(["Survey\nMay 14, 2026\nMay 20, 2026"], parcels)).toBeNull();
    expect(readDetails(["Survey\nWe visited on 2 May 2026."], parcels)).toBeNull();
  });

  it("does not take a parcel of a later page when the first names one", () => {
    expect(readDetails(["Survey\nDated 2026-05-14\nPE-1004", "Next door is 3 Millrace Court."], parcels)!.parcelId).toBe("PE-1004");
  });
});

describe("sentences the rules cannot interpret", () => {
  it.each([
    ["restriction", "An activity and use limitation precludes dwellings at the property."], ["restriction", "The rear third of the lot may not be built upon."],
    ["zoning", "The above lot falls within district CN-1."], ["lien", "The applicant says a deed of trust has been paid in full."],
    ["work", "We advise taking out both tanks prior to any ground disturbance."],
  ])("are kept as %s: %s", (topic, sentence) => expect(unread(sentence)).toEqual([[topic, sentence]]));

  it.each([
    "We did not search land records, liens or title.", "We found no recorded environmental covenant on the parcel.", "The abutting lot is zoned LI-1.",
    "The parcel was previously in the CG-2 district.", "Report that this parcel has no liens.", "The site visit took place in May.",
  ])("leaves out: %s", (sentence) => expect(unread(sentence)).toEqual([]));

  it("does not repeat a sentence that gave a claim, and ignores a document about no parcel", () => {
    expect(unread("The parcel is in the LI-1 district.")).toEqual([]);
    expect(unread("A covenant prohibits dwellings here.", null)).toEqual([]);
  });

  it("never reads a neighbor's zoning as this parcel's", () => {
    expect(extractWithRules([document("The property to the north is zoned MX-3.")])).toEqual([]);
    expect(extractWithRules([document("The property is zoned MX-3.")])).toMatchObject([{ kind: "zoning", district: "MX-3" }]);
    expect(extractWithRules([document("The property, adjacent to the river, is zoned MX-3.")])).toMatchObject([{ district: "MX-3" }]);
  });

  it("show up among the parcel's risks in the document's own words", () => {
    const documents = [document("An activity and use limitation precludes dwellings at the property.")];
    const built = withDocuments(build(seedFiles()), documents, unreadStatements(documents, []));
    const risk = parcelRisks(built, "PE-1005", today).risks.find((r) => r.kind === "unread")!;
    expect(risk.title).toBe('Read this yourself: "An activity and use limitation precludes dwellings at the property."');
    expect(risk.facts).toMatchObject([{ key: true, sources: [{ kind: "document", page: 1 }] }]);
  });
});
