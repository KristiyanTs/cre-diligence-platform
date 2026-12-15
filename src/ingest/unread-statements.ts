import type { DocumentClaim, SourceDocument, UnreadTopic } from "../core/documents.ts";
import { squash } from "../core/text.ts";
import { looksLikeInstruction } from "./instructions.ts";
import { sectionsOf, sentencesIn } from "./sections.ts";

// Finds sentences on subjects that can stop a deal and that gave no claim, so that wording nobody
// foresaw is put in front of the reader instead of being skipped. A word list is enough here: a false
// alarm shows one sentence too many, while the extraction rules would turn it into a false statement.

const topics: [UnreadTopic, RegExp][] = [
  ["restriction", /\b(covenants?|restrict(?:s|ed|ions?|ive)|use limitations?|easements?|rights? of way|preclud\w*|prohibit\w*|forbid\w*|forbidden|barred|not permitted|(?:may|shall|must) not be (?:used|occupied|built|constructed|developed|subdivided)|(?:no|nor any) (?:dwelling|residential|commercial|building|structure)\w*)\b/i],
  ["zoning", /\b(zoned|rezon\w*|zoning (?:district|classification|designation)|district [A-Z]{1,3}-?\d\w*|(?:lies|falls|located|is) (?:with)?in (?:the |an? )?[A-Z]{1,3}-?\d\w*)\b/i],
  ["lien", /\b(liens?|mortgag\w*|encumbrances?|encumbered|judgments? against|unpaid taxes|tax arrears|deed of trust)\b/i],
  ["work", new RegExp([
    "\\b(?:must|shall|should|need(?:s|ed)? to|(?:is|are) (?:to|required|recommended)|has yet to|have yet to|we (?:recommend|advise)|advisable|until)\\b[^.]*",
    "\\b(?:remov\\w*|install\\w*|remediat\\w*|mitigat\\w*|monitor\\w*|abat\\w*|repair\\w*|replac\\w*|decommission\\w*|tanks?|asbestos|clean-?up|excavat\\w*|taking out|built|tested)\\b",
  ].join(""), "i")],
];

/** What the writer did not look into or did not find, and what is no longer so. */
const notAStatement = new RegExp([
  "\\b(?:we|this (?:report|letter|assessment|disclosure|document)|it) (?:did|does|do|has|have) not\\b", "\\bwe (?:found|identified|observed|know of) no\\b",
  "\\bnot aware of\\b", "\\b(?:previously|formerly)\\b", "\\bmust not be compared\\b",
].join("|"), "i");
const otherHeading = /\b(superseded|withdrawn|draft|limitations of|scope)\b/i;
/** A sentence whose subject is land next door. Its zoning says nothing about this parcel. One that only mentions a neighbor still counts. */
export const aboutNeighbor = /^(?:the |an? )?(?:(?:adjoining|adjacent|abutting|neighbou?ring|nearby) |(?:property|parcel|lot|land|site|building)s? (?:to the (?:north|south|east|west)|next door|across the (?:street|road))\b)/i;

/** The sentences that no claim quotes. The first topic that fits decides. */
export function unreadStatements(documents: SourceDocument[], claims: DocumentClaim[]): DocumentClaim[] {
  const byDocument = Map.groupBy(claims, (c) => c.docId);
  return documents.flatMap((document) => {
    const { docId, parcelId } = document;
    if (parcelId === null) return [];
    const quoted = (byDocument.get(docId) ?? []).map((c) => squash(c.quote));
    const found: DocumentClaim[] = [];
    for (const { page, heading, bodyStart, end } of sectionsOf(document)) {
      if (otherHeading.test(heading)) continue;
      for (const sentence of sentencesIn(document.pages.find((p) => p.page === page)!.text.slice(bodyStart, end))) {
        const topic = topics.find(([, words]) => words.test(sentence))?.[0];
        if (!topic || notAStatement.test(sentence) || looksLikeInstruction(sentence)) continue;
        if (topic === "zoning" && aboutNeighbor.test(sentence)) continue;
        if (quoted.some((quote) => quote.includes(sentence) || sentence.includes(quote))) continue;
        found.push({ kind: "unread", topic, id: `${docId}/p${page}/unread-${found.length + 1}`, docId, page, parcelId, quote: sentence, method: "rule" });
      }
    }
    return found;
  });
}
