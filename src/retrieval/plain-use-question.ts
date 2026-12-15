import type { Use } from "../core/registry.ts";
import { maskUse } from "./router.ts";

// Recognizes "Can I build apartments here?" and its few variants. The page answers those with a large "Allowed"
// or "Not allowed" from the records. "Is it safe to renovate the offices?" also names a use, and "Allowed" would be
// a dangerous answer to it, so a question counts only if every word of it fits a known form.

const thing = "(?:property|parcel|building|site|land|lot|place|plot)";
const article = "(?:(?:an?|the|some|any|new|standalone|stand-alone)\\s)*";
const use = `${article}USE(?:\\s(?:uses?|developments?|projects?|buildings?|blocks?|complex|space|units?))?`;
// Parcel names are blanked out before this, so the place can be empty.
const place = `(?:\\s(?:here|there|(?:on|at|in|for)(?:\\s(?:this|the|that)\\s${thing})?))?(?:\\s(?:now|today|currently|right now))?`;
const subject = `(?:(?:i|we|you|someone|it|this|(?:this|the|that)\\s${thing})\\s)?`;
const object = `(?:\\s(?:it|this|(?:this|the|that)\\s${thing}))?`;
const may = "(?:can|could|may)\\s";

const forms = [
  `${may}${subject}(?:build|have|open|put|put up|develop|add|run|operate)\\s${use}`,
  `${may}${subject}(?:become|be|(?:be\\s)?(?:redeveloped|developed|converted|turned|changed|used)\\s(?:as|into|to|for))\\s${use}`,
  `${may}${subject}(?:redevelop|develop|convert|turn|change|use)${object}\\s(?:as|into|to|for)\\s${use}`,
  `${may}${use}\\sbe\\s(?:built|opened|developed|added|put)`,
  `(?:is|are)\\s${use}\\s(?:allowed|permitted|possible|legal)`,
  `does\\s${subject}(?:'s\\s)?(?:(?:the\\s)?(?:(?:current|historical|old|previous|former)\\s)?(?:zoning|zone)\\s(?:(?:classification|rules?)\\s)?(?:(?:of|for|here)\\s(?:(?:this|the)\\s${thing}\\s)?)?)?(?:permit|allow)\\s${use}`,
  `does\\s(?:the\\s)?city(?:\\sof(?:\\s[a-z]+){1,2})?\\s(?:permit|allow)\\s${use}`,
].map((form) => new RegExp(`^${form}${place}(\\sgiven\\s.+)?$`, "i"));
const aboutThePast = /\b(historical|old|previous|former) (zoning|zone)\b/i;

/** "Homes" can mean homes above shops too, which has its own rule. */
const oneKindOfHome = /\b(multi-?\s?family|apartments?|condos?|condominiums?|flats)\b/i;

/**
 * `withoutParcels` is the question with parcel names blanked out. Null if it asks anything but whether the use is allowed.
 * `hasConditions`: it also mentions older zoning or other requirements, so a "yes" from today's zoning would not settle it.
 */
export function readPlainUseQuestion(withoutParcels: string, named: Use): { hasConditions: boolean } | null {
  if (named === "multifamily_residential" && !oneKindOfHome.test(withoutParcels)) return null;
  const text = maskUse(withoutParcels, named, "USE")
    // "Parcel B" leaves "Parcel" and a gap behind.
    .replace(/\bparcel(?=\s{2}|\s*$|\s+[?'(])/gi, " ").replace(/^\s*for\s*\(?\s*\)?\s*:/i, "").replace(/[?.!,\s]+/g, " ").replace(/USE(?: USE)+/g, "USE").trim();
  const match = forms.map((form) => form.exec(text)).find((m) => m !== null);
  return match ? { hasConditions: match[1] !== undefined || aboutThePast.test(text) } : null;
}
