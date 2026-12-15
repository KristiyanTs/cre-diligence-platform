import { createWriteStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { finished } from "node:stream/promises";
import PDFDocument from "pdfkit";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadDocuments } from "../src/ingest/load-documents.ts";

let directory: string;
beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), "ingest-")); });
afterEach(() => rm(directory, { recursive: true }));

/** Each page is a list of lines. An empty list gives a page without text. */
async function writePdf(name: string, pages: string[][]): Promise<void> {
  const pdf = new PDFDocument({ size: "LETTER", autoFirstPage: false, info: { Title: "Not the title", Author: "Not the issuer" } });
  const file = createWriteStream(join(directory, name));
  pdf.pipe(file);
  for (const lines of pages) {
    pdf.addPage();
    if (lines.length === 0) pdf.rect(100, 100, 50, 50).stroke();
    for (const line of lines) pdf.text(line);
  }
  pdf.end();
  await finished(file);
}

const header = (page: number, count: number, issuedOn = "2025-03-04", subject = "Parcel PE-7") =>
  ["Site Report", `Acme Surveys  |  Issued ${issuedOn}  |  ${subject}  |  Page ${page} of ${count}`];
const good = [[...header(1, 1), "1. Scope", "A visit to the site."]];
const messages = async () => (await loadDocuments(directory)).issues.map((i) => [i.recordId, i.row, i.message]);

describe("loading PDFs", () => {
  it("takes the details from the printed header, not from hidden file properties", async () => {
    await writePdf("report-1.pdf", good);
    const { documents, issues } = await loadDocuments(directory);
    expect(issues).toEqual([]);
    expect(documents).toMatchObject([{ docId: "report-1", title: "Site Report", issuer: "Acme Surveys", issuedOn: "2025-03-04", parcelId: "PE-7" }]);
    expect(documents[0]!.pages[0]!.text).toContain("\n1. Scope\nA visit to the site.");
  });

  it("accepts a document that covers no single parcel", async () => {
    await writePdf("memo.pdf", [[...header(1, 1, "2025-03-04", "No single parcel"), "General advice."]]);
    expect((await loadDocuments(directory)).documents[0]?.parcelId).toBeNull();
  });

  it("reports an unreadable file and loads the others", async () => {
    await writeFile(join(directory, "a-broken.pdf"), "this is not a PDF");
    await writePdf("b-good.pdf", good);
    const { documents, issues } = await loadDocuments(directory);
    expect(documents.map((d) => d.docId)).toEqual(["b-good"]);
    expect(issues).toEqual([{ file: "documents", row: 0, recordId: "a-broken", message: expect.stringContaining("a-broken.pdf: file could not be read") }]);
  });

  it("reports pages without text and keeps the numbers of the others", async () => {
    await writePdf("scan.pdf", [[...header(1, 4), "First."], [], header(3, 4), [...header(4, 4), "Last."]]);
    const { documents, issues } = await loadDocuments(directory);
    expect(documents[0]!.pages.map((p) => p.page)).toEqual([1, 4]);
    expect(issues.map((i) => i.row)).toEqual([2, 3]);
    expect(issues[0]?.message).toBe("scan.pdf page 2: page has no readable text, it may be a scan");
  });

  it.each([
    ["no header and no date", [["1. Scope", "A visit."]], "no page header, and the first page gives no single date of issue"],
    ["an impossible issue date", [[...header(1, 1, "2025-02-30"), "A visit."]], "its page header gives an impossible issue date, 2025-02-30"],
  ])("reports a document with %s instead of guessing", async (_name, pages, reason) => {
    await writePdf("odd.pdf", pages);
    expect((await loadDocuments(directory)).documents).toEqual([]);
    expect(await messages()).toEqual([["odd", 0, `odd.pdf: document not loaded: ${reason}`]]);
  });

  it("reads the details from the text when the header differs, and asks for confirmation", async () => {
    await writePdf("letter.pdf", [["Zoning Letter", "Dated March 4, 2025", "Re: 18 Tannery Row", "The lot is zoned LI-1."]]);
    const { documents, issues } = await loadDocuments(directory, [{ id: "PE-1001", address: "18 Tannery Row" }]);
    expect(documents).toMatchObject([{ title: "Zoning Letter", issuedOn: "2025-03-04", parcelId: "PE-1001" }]);
    expect(issues.map((i) => i.message)).toEqual([expect.stringContaining("Please confirm")]);
  });

  it("reports missing pages", async () => {
    await writePdf("short.pdf", [[...header(1, 3), "A visit."]]);
    expect(await messages()).toEqual([["short", 0, "short.pdf: document says it has 3 pages, the file has 1"]]);
  });

  it("reports files of other types and an empty directory", async () => {
    expect(await messages()).toEqual([[null, 0, "no documents found"]]);
    await writeFile(join(directory, "lease.docx"), "x");
    expect(await messages()).toEqual([["lease", 0, "lease.docx: not a PDF, not loaded"]]);
  });

  it("fails when the directory does not exist", async () => {
    await expect(loadDocuments(join(directory, "nowhere"))).rejects.toThrow("ENOENT");
  });

  it("keeps a word whole when a line breaks at its hyphen", async () => {
    await writePdf("hyphen.pdf", [[...header(1, 1), "Install the sub-\nslab venting system."]]);
    expect((await loadDocuments(directory)).documents[0]!.pages[0]!.text).toContain("Install the sub-slab\nventing system.");
  });
});
