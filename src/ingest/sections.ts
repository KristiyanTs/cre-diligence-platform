import type { SourceDocument } from "../core/documents.ts";
import { squash } from "../core/text.ts";

// Finds headings, sentences and the printed page header in page text.

export interface PageHeader { title: string; issuer: string; issuedOn: string; parcelId: string | null; pageCount: number; end: number }

const headerLine = /^(.+?) *\| *Issued (\d{4}-\d{2}-\d{2}) *\| *(?:Parcel (\S+)|No single parcel) *\| *Page \d+ of (\d+)$/m;

/** The line "issuer | Issued date | Parcel ID | Page n of m", with the title on the line above it. */
export function readHeader(text: string): PageHeader | null {
  const match = headerLine.exec(text);
  const title = match && text.slice(0, match.index).trim().split("\n").at(-1)?.trim();
  if (!match || !title) return null;
  return {
    title, issuer: match[1]!, issuedOn: match[2]!, parcelId: match[3] ?? null, pageCount: Number(match[4]),
    end: match.index + match[0].length,
  };
}

/** "4. Required mitigation", "4.1 Soil", "Appendix A. Photo log" or "SITE CONDITIONS". A line ending in a period is a sentence. */
const headingLine = /^(?:(?:\d{1,2}\.(?:\d{1,2}\.?)*|Appendix [A-Z]\.) \p{Lu}.{0,60}(?<![.,;:])|\p{Lu}{3,}(?:[ ,&/-]+\p{Lu}+){1,8})$/gmu;

/** Part of one page under one heading. `bodyStart` is where the text after the heading line begins. */
export interface Section { page: number; heading: string; start: number; bodyStart: number; end: number }

/** Covers all text except the page header. Text before the first heading of a page continues the section before it. */
export function sectionsOf(document: SourceDocument): Section[] {
  const sections: Section[] = [];
  let heading = document.title;
  for (const { page, text } of document.pages) {
    const bodyStart = readHeader(text)?.end ?? 0;
    const headings = [...text.matchAll(headingLine)].filter((match) => match.index >= bodyStart);
    const firstHeading = headings[0]?.index ?? text.length;
    if (text.slice(bodyStart, firstHeading).trim()) {
      sections.push({ page, heading, start: bodyStart, bodyStart, end: firstHeading });
    }
    headings.forEach((match, i) => {
      heading = match[0];
      sections.push({
        page, heading, start: match.index, bodyStart: match.index + heading.length, end: headings[i + 1]?.index ?? text.length,
      });
    });
  }
  return sections;
}

export const sentencesIn = (text: string): string[] => squash(text).split(/(?<=[.!?]) (?=["'(]?\p{Lu})/u).filter(Boolean);
