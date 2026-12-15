import type { Conflict, PropertySummary, QueryResponse, UseFinding } from "../server/contract.ts";
import { labelOfUse, openDisputes, verdictOnUse, type LongAnswer } from "./property-wording.ts";
import { passagePlace, plainDates, sourceNames } from "./wording.ts";

/** The short answer above everything else. `fromAi` marks words a model wrote. */
export type Headline = Omit<LongAnswer, "advice"> & { advice: string | null; fromAi: boolean };

export interface UseAnswer { finding: UseFinding; property: PropertySummary }

const verdictWords = /^(Yes|No|Not|Partly|In part)\b/;

/** The rule-based answer, when the question was whether one use is allowed on one property today. */
export function answerAboutUse({ asksUse }: Pick<QueryResponse, "asksUse">, property: PropertySummary | null): UseAnswer | null {
  const finding = property?.uses.find((u) => u.use === asksUse?.use);
  // "Can I build shops, given the buried tank?" needs more than the zoning's "yes".
  if (!property || property.parcel.id !== asksUse?.parcelId || !finding || (asksUse?.hasConditions && labelOfUse(finding).tone !== "bad")) return null;
  return { property, finding };
}

/** Longer than this it is a paragraph, not a headline. */
const maxTitleLength = 150;

function firstSentence(text: string): string {
  const sentences = [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(text)].map((s) => s.segment);
  let first = "";
  // "Harbor Point Holding Co. owns it" and "No. The district changed" are not over at the first period.
  for (const sentence of sentences) {
    first += sentence;
    if (first.trim().length > 12 && !/\b(Co|Inc|Ltd|Corp|L\.L\.C|L\.P|No|St|Ave)\.\s*$/.test(first)) break;
  }
  return first.trim();
}

export function answerHeadline(response: QueryResponse, use: UseAnswer | null): Headline {
  const byCode = (tone: Headline["tone"], icon: Headline["icon"], title: string, text: string): Headline => ({ tone, icon, title, text, advice: null, fromAi: false });
  // The registry answers this one outright, so the same words appear with the AI, without it and when it fails.
  if (use) return { ...verdictOnUse(use.finding), fromAi: false };
  switch (response.status) {
    case "not_found": return byCode("plain", "question", "That isn't in the records", response.summary);
    case "needs_clarification": return byCode("plain", "question", "We need a bit more detail", response.summary);
    case "insufficient_evidence": return byCode("plain", "question", "We can't tell", response.summary);
    case "model_error": return byCode("plain", "register", "Here is what the records say", "The AI could not write an answer this time.");
    case "conflict": return byCode("warn", "split", "It's not clear yet", response.summary);
    case "answered": {
      const main = response.claims.find((claim) => claim.main) ?? response.claims[0];
      if (response.mode?.kind === "no_model") {
        return byCode("plain", "register", "Here is what the records say", "Written AI answers are available for the example questions. For this one, the records and passages that match it are below, without a written conclusion.");
      }
      if (!main) return byCode("plain", "register", "Here is what the records say", response.summary);
      // One building's "Yes" must not stand above another's "No".
      const verdicts = new Set(response.claims.flatMap((claim) => (claim.main ? verdictWords.exec(claim.text)?.[1] ?? [] : [])));
      if (verdicts.size > 1 || response.pack.entities.filter((e) => e.type === "parcel").length > 1) {
        return byCode("plain", "spark", "Here is what we found", "Your question has more than one answer. Each is below.");
      }
      const text = plainDates(main.text);
      // "Not fully. The owner states that..." already opens with its own headline.
      const verdict = /^((?:Yes|No|Not|Partly|In part)\b[^.,]{0,25})\.\s+(?=\S)/.exec(text);
      if (verdict) return { ...byCode("plain", "spark", verdict[1]!, firstSentence(text.slice(verdict[0].length))), fromAi: true };
      const sentence = firstSentence(text);
      return sentence.length <= maxTitleLength ? { ...byCode("plain", "spark", sentence, response.summary), fromAi: true }
        : { ...byCode("plain", "spark", "Here is what we found", sentence), fromAi: true };
    }
  }
}

/** A conflict about one use is drawn as large tiles. The others are listed in words. */
export const isDrawnAsTiles = (conflict: Conflict, use: UseAnswer | null) => conflict.unresolved && use !== null && openDisputes(use.finding).length > 0;

/** The answer as plain text, with both sides of every disagreement and the sources. */
export function answerAsText(question: string, headline: Headline, response: QueryResponse): string {
  const { pack, claims, graph } = response;
  const missing = [...new Set([...response.missing, ...pack.missing])];
  // As on the page: without AI statements every record found is part of the answer.
  const facts = pack.facts.filter((f) => f.key || claims.length === 0);
  const cited = new Set([...claims.flatMap((c) => c.citations.map((x) => x.id)), ...pack.conflicts.flatMap((c) => c.positions.flatMap((p) => p.citationIds)), ...facts.map((f) => f.id)]);
  const sources = [...new Set([...pack.facts.filter((f) => cited.has(f.id)).flatMap((f) => f.sources.map((s) =>
    `${sourceNames([s], graph).join()}${s.kind === "registry" ? `, record ${s.recordId}` : ""}`)), ...pack.passages.filter((p) => cited.has(p.id)).map(passagePlace)])];
  const section = (title: string, lines: string[]) => (lines.length > 0 ? [`${title}\n${lines.map((line) => `- ${line}`).join("\n")}`] : []);
  return [
    `${question}${response.askedAbout ? ` (asked about ${response.askedAbout.label})` : ""}`, `${headline.title}\n${headline.text}`,
    ...section("The sources differ:", pack.conflicts.flatMap((c) => c.positions.map((p) => plainDates(p.text)))),
    ...section("Written by AI, then checked against the sources:", claims.map((c) => plainDates(c.text))),
    ...section("From the records:", facts.map((f) => plainDates(f.text))),
    ...response.alsoOnRecord.flatMap(({ parcel, risks }) => section(`Also check before you buy ${parcel.address}:`, risks.map((r) => r.title))),
    ...section("Missing:", missing), ...section("Warnings:", pack.warnings), ...section("Sources:", sources),
    `Records as of ${plainDates(pack.asOf)}. A property can have risks these records don't show.`,
  ].join("\n\n");
}
