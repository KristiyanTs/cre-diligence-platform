import { isIsoDate } from "../core/registry.ts";
import { normalizeText, valuesIn } from "../synthesis/values.ts";

// Finds title, date, issuer and parcel in the text of a document that has no standard page header.
// It never picks between candidates: two possible parcels give none, two possible dates give none.

export interface ParcelOnRecord { id: string; address: string }
export interface Details { title: string; issuer: string; issuedOn: string; parcelId: string | null }

const unique = <T>(items: T[]) => [...new Set(items)];
const isoDate = /\d{4}-\d{2}-\d{2}/g;
const datesIn = (text: string) => unique(normalizeText(text).match(isoDate) ?? []).filter(isIsoDate);

/** "Issued 4 March 2025" or "Report date: 2025-03-04". A date of a visit or a request is not the date of the document. */
const dateLabel = /\b(issued|dated|date of (?:issue|report|letter)|(?:report|issue|letter) date|^date)\b/i;

function findDate(lines: string[]): string | null {
  const labelled = unique(lines.filter((line) => dateLabel.test(line)).flatMap(datesIn));
  if (labelled.length > 0) return labelled.length === 1 ? labelled[0]! : null;
  const alone = unique(lines.filter((line) => /^\d{4}-\d{2}-\d{2}$/.test(normalizeText(line).trim())).flatMap(datesIn));
  return alone.length === 1 ? alone[0]! : null;
}

const plain = (text: string) => text.toLowerCase().replace(/[.,]/g, " ").replace(/\b(street|str)\b/g, "st").replace(/\broad\b/g, "rd")
  .replace(/\bavenue\b/g, "ave").replace(/\blane\b/g, "ln").replace(/\bcourt\b/g, "ct").replace(/\s+/g, " ").trim();

/** Parcels on record named by ID or full address. */
function parcelsIn(text: string, parcels: ParcelOnRecord[]): string[] {
  const ids = valuesIn(text).ids;
  const words = ` ${plain(text)} `;
  return parcels.filter((p) => ids.has(p.id.replaceAll("-", "")) || words.includes(` ${plain(p.address)} `)).map((p) => p.id);
}

/** Null when the document gives no single date, because nothing it says can then be compared with the registries. */
export function readDetails(pages: string[], parcels: ParcelOnRecord[]): Details | null {
  const lines = (pages[0] ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const issuedOn = findDate(lines);
  if (!issuedOn || !lines[0]) return null;
  // The first page says what a document is about. Later pages often name neighbors.
  const onFirst = parcelsIn(lines.join("\n"), parcels);
  const named = onFirst.length > 0 ? onFirst : parcelsIn(pages.join("\n"), parcels);
  const issuer = lines.map((line) => /^(?:prepared|issued|written) by:? +(.{3,80})$/i.exec(line)?.[1]).find(Boolean);
  return { title: lines[0].slice(0, 100), issuer: issuer ?? "an issuer the app could not read", issuedOn, parcelId: named.length === 1 ? named[0]! : null };
}
