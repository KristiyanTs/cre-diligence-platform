import type { DocumentClaim, SourceDocument } from "../core/documents.ts";
import type { Use } from "../core/registry.ts";
import { looksLikeInstruction } from "./instructions.ts";
import { sectionsOf, sentencesIn } from "./sections.ts";
import { aboutNeighbor } from "./unread-statements.ts";

// Extracts claims from the fixed wording of inspection reports and disclosures, without a model.
// Findings and mitigation are read only under headings that announce them, so remarks about a
// neighbor or a withdrawn draft stay out. Wording the rules do not know yields no claim; search
// still covers that text.

type Content<T = DocumentClaim> = T extends DocumentClaim ? Omit<T, "id" | "docId" | "page" | "parcelId" | "method"> : never;

const findingsHeading = /\bfindings\b/i;
const mitigationHeading = /\b(mitigation|remediation|recommendations|continuing obligations)\b/i;
const otherSubject = /\b(superseded|withdrawn|draft|earlier|neighboring|adjoining)\b/i;

const requirement = /\b(must|shall)\b|\b(is|are) (required|recommended)\b|\bwe recommend\b/i;
const nothingRequired = /^no\b.*\b(required|recommended|needed)\b/i;
const work = /\b(mitigation|remediation|removal|measures?|cap|barrier|venting|tank|tile)\b/i;
const doneVerb = "(?:completed|installed|removed|carried out)";
const beVerb = "(?:is|are|was|were|has|have|had)";
const done = new RegExp(`\\b${beVerb}(?: \\w+){0,3} ${doneVerb}\\b`, "i");
/** The negation belongs to the work itself: "was never completed", "neither measure has been installed". */
const notFinished = new RegExp([
  `\\b(?:not|never|yet to|to be|being|only|partly|partially)(?: (?:yet|ever|been|be|fully|partly|partially|properly))* ${doneVerb}\\b`,
  `\\bno (?:\\w+ ){1,2}${beVerb}(?: (?:yet|ever|been))* ${doneVerb}\\b`, `\\bneither (?:\\w+ ){1,8}${beVerb}(?: been)? ${doneVerb}\\b`,
].join("|"), "i");

const month = "(?:January|February|March|April|May|June|July|August|September|October|November|December)";
const time = `(?:early |mid-|late )?(?:(?:\\d{1,2} )?${month}(?: \\d{1,2},)?(?: \\d{4})?|\\d{4})`;
/** The whole sentence says the work is done and adds only when, by whom, or that it passed. Any other word could be a limit. */
const plainlyDone = new RegExp(`^([^,;:()]+?) (?:was|were|is|are|has been|have been)(?: (?:fully|successfully))? ${doneVerb}(?: (?:by|under) (?:a |an |the )?(?:licensed |registered )?(?:contractor|owner|specialist|\\p{Lu}[\\p{L}.&-]*(?: \\p{Lu}[\\p{L}.&-]*)*))?(?: (?:in|on|by|during) ${time})?(?:,? and (?:(?:the \\w+|it|they|both) )?(?:has |have )?passed (?:(?:its|the|their|all|an?) )?(?:\\w+ )?(?:inspections?|tests?))?\\.?$`, "u");
/** A subject that names less than the whole of the work. */
const partOfWork = /\b(no|neither|none|not|part|parts|portion|half|some|most|many|several|one|first|initial|phase|stage|section|temporary|interim|trial|pilot|draft|design|plans?|planning|purchase|percent|\d+)\b|%/i;
/** A later sentence that takes the statement back. */
const setback = /\b(fail\w*|leak\w*|defect\w*|damaged|incomplete|however|reject\w*|did not pass|has not|have not|not yet|remains? to|must still|again)\b/i;

/** Work counts as completed only when the sentence says so without any condition. Otherwise its status stays unknown. */
export function workStatus(sentence: string): "outstanding" | "completed" | "unknown" {
  if (notFinished.test(sentence)) return "outstanding";
  const subject = plainlyDone.exec(sentence.trim())?.[1];
  return subject && !partOfWork.test(subject) ? "completed" : "unknown";
}
/** Statements have a verb form that commands lack. */
const statement = /\b(is|are|was|were|has|have|did|contains?|exceeds?|shows?|indicates?|remains?|extends?|\w+ed)\b/i;

/** "The parcel is in the LI-1 district", "is classified as LI-1" or "Zoning district: LI-1". */
const zoning = /^(?:the |this )?(?:parcel|property|site)\b.*?\b(?:is|remains) (?:zoned|classified|designated|(?:located |situated )?(?:with)?in)(?: as| the| zoning| district| zone)* ([A-Z]{1,3}-\d+)\b|^(?:current |present )?zoning(?: district| classification| designation)?: ([A-Z]{1,3}-\d+)\b/i;
const ownerStatement = /\bowner\b.*\b(states?|stated|confirms?|confirmed|represents?|represented) that\b/i;
const covenant = /\bcovenant\b.*\b(prohibits?|restricts?|bars?|forbids?)\b/i;
const exception = /\b(other than|except)\b/i;

const useWords: [RegExp, Use[]][] = [
  // Mixed use includes dwellings by definition, so a ban on residential use covers it.
  [/\b(residential|dwellings?|housing)\b/i, ["mixed_use", "multifamily_residential"]],
  [/\bretail\b/i, ["retail"]],
  [/\boffices?\b/i, ["office"]],
  [/\blight industrial\b/i, ["light_industrial"]],
];

/** "Any use other than X" names the allowed use, so nothing is derived from it. The quote still shows it. */
const prohibitedUses = (text: string): Use[] =>
  exception.test(text) ? [] : useWords.flatMap(([words, uses]) => (words.test(text) ? uses : []));

/** What the other sentences of the section say about the work. */
interface SectionWork { notDone: boolean; setback: boolean }

function readWork(sentence: string, heading: string, section: SectionWork): Content | null {
  const inFindings = findingsHeading.test(heading);
  if (otherSubject.test(heading) || !(inFindings || mitigationHeading.test(heading))) return null;
  if (nothingRequired.test(sentence)) return { kind: "finding", summary: sentence, quote: sentence };
  if (requirement.test(sentence)) return { kind: "mitigation", summary: sentence, quote: sentence, status: section.notDone ? "outstanding" : "unknown" };
  if (work.test(sentence) && done.test(sentence)) {
    const status = workStatus(sentence);
    return { kind: "mitigation", summary: sentence, quote: sentence, status: status === "completed" && section.setback ? "unknown" : status };
  }
  return inFindings && statement.test(sentence) ? { kind: "finding", summary: sentence, quote: sentence } : null;
}

function readSentence(sentence: string, next: string | undefined, heading: string, section: SectionWork): Content | null {
  const [, inSentence, inField] = zoning.exec(sentence) ?? [];
  const district = inSentence ?? inField;
  if (district && !aboutNeighbor.test(sentence)) return { kind: "zoning", district: district.toUpperCase(), quote: sentence };
  if (covenant.test(sentence) && !/\bno\b.*\bcovenant\b/i.test(sentence)) {
    const quote = next && /^(the|this) covenant\b/i.test(next) && !looksLikeInstruction(next) ? `${sentence} ${next}` : sentence;
    const instrumentRef = /\binstrument ([A-Z]+(?:-\d+)+)/.exec(sentence)?.[1] ?? "not stated";
    return { kind: "covenant", instrumentRef, prohibitedUses: prohibitedUses(sentence), quote };
  }
  if (ownerStatement.test(sentence)) return { kind: "owner_statement", summary: sentence, quote: sentence };
  return readWork(sentence, heading, section);
}

/** The one parcel a sentence names, else the parcel the document covers. */
function parcelOf(sentence: string, document: SourceDocument): string | null {
  const named = new Set(sentence.match(/\bPE-\d+\b/g));
  return named.size === 1 ? [...named][0]! : document.parcelId;
}

export function extractWithRules(documents: SourceDocument[]): DocumentClaim[] {
  return documents.flatMap((document) => {
    const claims: DocumentClaim[] = [];
    for (const { page, heading, bodyStart, end } of sectionsOf(document)) {
      const sentences = sentencesIn(document.pages.find((p) => p.page === page)!.text.slice(bodyStart, end));
      const reported = sentences.filter((s) => !looksLikeInstruction(s) && !requirement.test(s));
      const section: SectionWork = { notDone: reported.some((s) => work.test(s) && notFinished.test(s)), setback: reported.some((s) => setback.test(s)) };
      sentences.forEach((sentence, i) => {
        const parcelId = parcelOf(sentence, document);
        if (parcelId === null || looksLikeInstruction(sentence)) return;
        const content = readSentence(sentence, sentences[i + 1], heading, section);
        if (!content) return;
        const number = claims.filter((c) => c.page === page && c.kind === content.kind).length + 1;
        claims.push({ ...content, id: `${document.docId}/p${page}/${content.kind}-${number}`, docId: document.docId, page, parcelId, method: "rule" });
      });
    }
    return claims;
  });
}
