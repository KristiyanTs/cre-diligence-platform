import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { getDocumentProxy } from "unpdf";
import { z } from "zod";
import type { DocumentPage, SourceDocument } from "../core/documents.ts";
import { isIsoDate, type Issue } from "../core/registry.ts";
import { readDetails, type ParcelOnRecord } from "./read-details.ts";
import { readHeader } from "./sections.ts";

type Pdf = Awaited<ReturnType<typeof getDocumentProxy>>;

export interface LoadedDocuments { documents: SourceDocument[]; issues: Issue[] }

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function pageText(pdf: Pdf, page: number): Promise<string> {
  const { items } = await (await pdf.getPage(page)).getTextContent();
  const text = items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
  // Lines break after hyphens. Moving the break keeps "sub-slab" in one piece, so quotes still match.
  return text.replace(/(\S-)\n(\S+) ?/g, "$1$2\n");
}

async function loadDocument(path: string, docId: string, parcels: ParcelOnRecord[], report: (page: number, message: string) => void): Promise<SourceDocument | null> {
  const pdf = await getDocumentProxy(new Uint8Array(await readFile(path)), { verbosity: 0 });
  const pages: DocumentPage[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    try {
      const text = await pageText(pdf, page);
      // A scanned page may carry a printed header and nothing else.
      if (text.slice(readHeader(text)?.end ?? 0).trim()) pages.push({ page, text });
      else report(page, "page has no readable text, it may be a scan");
    } catch (error) {
      report(page, `page could not be read: ${messageOf(error)}`);
    }
  }
  const header = pages.map(({ text }) => readHeader(text)).find((found) => found !== null);
  if (!header) {
    const details = readDetails(pages.map(({ text }) => text), parcels);
    if (!details) {
      report(0, "document not loaded: no page header, and the first page gives no single date of issue");
      return null;
    }
    const subject = details.parcelId ? `parcel ${details.parcelId}` : "no single parcel on record, so it is searched but not compared with any";
    report(0, `no page header, so its details were read from the text: "${details.title}", issued on ${details.issuedOn}, about ${subject}. Please confirm`);
    return { docId, ...details, pages };
  }
  if (!isIsoDate(header.issuedOn)) {
    report(0, `document not loaded: its page header gives an impossible issue date, ${header.issuedOn}`);
    return null;
  }
  if (header.pageCount !== pdf.numPages) report(0, `document says it has ${header.pageCount} pages, the file has ${pdf.numPages}`);
  const { title, issuer, issuedOn, parcelId } = header;
  return { docId, title, issuer, issuedOn, parcelId, pages };
}

/**
 * Reads every PDF in a directory. The file name gives the document ID and the printed page header
 * gives the rest. Without a header the details come from the first page, matched with `parcels`, and are
 * reported for a person to confirm. Anything that cannot be read is reported and the other files still load.
 */
export async function loadDocuments(directory: string, parcels: ParcelOnRecord[] = []): Promise<LoadedDocuments> {
  const documents: SourceDocument[] = [];
  const issues: Issue[] = [];
  const files = (await readdir(directory)).filter((name) => !name.startsWith(".")).sort();
  if (files.length === 0) issues.push({ file: "documents", row: 0, recordId: null, message: "no documents found" });
  for (const file of files) {
    const docId = basename(file, extname(file));
    const report = (page: number, message: string) =>
      issues.push({ file: "documents", row: page, recordId: docId, message: `${file}${page > 0 ? ` page ${page}` : ""}: ${message}` });
    if (extname(file).toLowerCase() !== ".pdf") {
      report(0, "not a PDF, not loaded");
      continue;
    }
    try {
      const document = await loadDocument(join(directory, file), docId, parcels, report);
      if (document) documents.push(document);
    } catch (error) {
      report(0, `file could not be read: ${messageOf(error)}`);
    }
  }
  return { documents, issues };
}

const textDocument = z.object({ docId: z.string().min(1), pages: z.array(z.string()).min(1) });

/**
 * Reads documents whose text was taken out of the PDFs beforehand, one JSON object per line. Opening thousands of
 * PDFs at every start would take minutes. The printed header gives the details.
 * `known` holds the IDs already in use.
 */
export function loadTextDocuments(path: string, known: string[] = []): LoadedDocuments {
  const documents: SourceDocument[] = [];
  const issues: Issue[] = [];
  const lines = readFileSync(path, "utf8").split("\n");
  const taken = new Set(known);
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const report = (recordId: string | null, message: string) => issues.push({ file: "documents", row: 0, recordId, message: `${basename(path)} line ${i + 1}: ${message}` });
    try {
      const { docId, pages } = textDocument.parse(JSON.parse(line));
      if (taken.has(docId)) return report(docId, "document not loaded: another one has the same ID");
      const header = pages.map((text) => readHeader(text)).find((found) => found !== null);
      if (!header || !isIsoDate(header.issuedOn)) return report(docId, "document not loaded: no page header with a valid date of issue");
      if (header.pageCount !== pages.length) report(docId, `document says it has ${header.pageCount} pages, the file has ${pages.length}`);
      const readable = pages.map((text, i) => ({ page: i + 1, text })).filter(({ page, text }) => {
        const hasText = text.slice(readHeader(text)?.end ?? 0).trim() !== "";
        if (!hasText) report(docId, `page ${page} has no readable text`);
        return hasText;
      });
      taken.add(docId);
      const { title, issuer, issuedOn, parcelId } = header;
      documents.push({ docId, title, issuer, issuedOn, parcelId, pages: readable, textOnly: true });
    } catch (error) {
      report(null, `document not loaded: ${messageOf(error)}`);
    }
  });
  return { documents, issues };
}
