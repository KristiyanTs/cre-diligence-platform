import type { Chunk, SourceDocument } from "../core/documents.ts";
import { sectionsOf } from "./sections.ts";

/** Common embedding models silently ignore input past 256 tokens. The longest seed tables need about a quarter token per character. */
const MAX_CHARACTERS = 800;

/** Where to end a piece that starts at `start`: after a sentence if possible, else a line, else a word. */
function cutAfter(text: string, start: number, end: number): number {
  if (end - start <= MAX_CHARACTERS) return end;
  const window = text.slice(start, start + MAX_CHARACTERS);
  const sentence = [...window.matchAll(/[.!?]\s/g)].at(-1)?.index ?? -1;
  const cuts = [sentence, window.lastIndexOf("\n"), window.lastIndexOf(" ")];
  // A cut in the first half would leave a tiny piece, so it is passed over.
  const cut = cuts.find((position) => position > MAX_CHARACTERS / 2);
  return start + (cut === undefined ? MAX_CHARACTERS : cut + 1);
}

const skipSpace = (text: string, position: number) => position + text.slice(position).search(/\S|$/);

const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");

/** One chunk per section and page, split further when long. IDs look like "doc/p2/4-required-mitigation". */
export function chunkDocuments(documents: SourceDocument[]): Chunk[] {
  return documents.flatMap((document) => {
    const chunks: Chunk[] = [];
    const used = new Map<string, number>();
    for (const section of sectionsOf(document)) {
      const pageText = document.pages.find((p) => p.page === section.page)!.text;
      for (let start = skipSpace(pageText, section.start); start < section.end; ) {
        const to = cutAfter(pageText, start, section.end);
        const text = pageText.slice(start, to).trimEnd();
        const base = `${document.docId}/p${section.page}/${slug(section.heading)}`;
        const count = (used.get(base) ?? 0) + 1;
        used.set(base, count);
        chunks.push({
          id: count === 1 ? base : `${base}/${count}`, docId: document.docId, parcelId: document.parcelId,
          page: section.page, start, end: start + text.length, heading: section.heading, text,
        });
        start = skipSpace(pageText, to);
      }
    }
    return chunks;
  });
}
