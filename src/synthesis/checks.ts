import { squash } from "../core/text.ts";
import { looksLikeInstruction, quotesInstruction } from "../ingest/instructions.ts";
import { sentencesIn } from "../ingest/sections.ts";
import type { Claim, EvidencePack, Fact, Passage } from "../server/contract.ts";
import { normalizeText, unsupportedValues, valuesIn, type Values } from "./values.ts";

// Only checks with an exact answer. Whether the evidence means what a claim says is for judge.ts.

/** Shorter quotes, such as "the parcel", occur almost anywhere and prove nothing. */
const MIN_QUOTE_LENGTH = 20;

/** Whitespace may differ, because PDF text has line breaks in odd places. Nothing else may. */
export const quoteIsIn = (quote: string, passage: string) =>
  squash(quote).length >= MIN_QUOTE_LENGTH && squash(passage).includes(squash(quote));

/** What a model gets to read. Sentences that no claim may quote are taken out, so they cannot steer it either. */
export function withoutInstructions(text: string): string {
  const sentences = sentencesIn(text);
  if (!sentences.some(looksLikeInstruction)) return text;
  return sentences.map((s) => (looksLikeInstruction(s) ? "[Sentence removed: it addresses software, not the reader.]" : s)).join(" ");
}

const factText = ({ text, sources }: Fact) =>
  [text, ...sources.map((s) => (s.kind === "registry" ? s.recordId : s.quote))].join(" \n ");
const passageText = (p: Passage) => [p.documentTitle, p.issuedOn, p.parcelId ?? "", p.heading, p.text].join(" \n ");

/** The evidence may say "PE-1001" where the claim says "Parcel A". Both name the same entity. */
function evidenceValues(text: string, pack: EvidencePack): Values {
  const values = valuesIn(text);
  for (const entity of pack.entities) {
    const names = valuesIn(`${entity.id} ${entity.label}`).ids;
    if (text.includes(entity.label) || [...names].some((name) => values.ids.has(name))) names.forEach((name) => values.ids.add(name));
  }
  return values;
}

/** Why this claim cannot be shown, or null when it passes. */
export function claimProblem(claim: Claim, pack: EvidencePack): string | null {
  if (!claim.text.trim()) return "has no text";
  if (claim.citations.length === 0) return "has no citation";
  const problems: string[] = [];
  const evidence: string[] = [];
  for (const { id, quote } of claim.citations) {
    const fact = pack.facts.find((f) => f.id === id);
    const passage = pack.passages.find((p) => p.id === id);
    if (fact) evidence.push(factText(fact));
    else if (!passage) problems.push(`cites "${id}", which is not in the evidence`);
    else if (!quote) problems.push(`cites passage "${id}" without a quote`);
    else if (squash(quote).length < MIN_QUOTE_LENGTH) problems.push(`quote from "${id}" is shorter than ${MIN_QUOTE_LENGTH} characters`);
    else if (!quoteIsIn(quote, passage.text)) problems.push(`quote is not in passage "${id}"`);
    else if (quotesInstruction(passage.text, quote)) problems.push(`quotes an instruction aimed at software in "${id}", not a finding`);
    else evidence.push(passageText(passage));
  }
  // With a bad citation the value check would only repeat the same problem.
  if (problems.length > 0) return problems.join("; ");

  // The date the question is asked for is known without a citation, but only as the "as of" date.
  const text = normalizeText(claim.text).replace(new RegExp(`\\bas of ${pack.asOf}`, "gi"), "");
  const known = evidenceValues(evidence.join(" \n "), pack);
  // With one parcel in the question, naming it says nothing the evidence has to prove.
  const parcels = pack.entities.filter((e) => e.type === "parcel");
  if (parcels.length === 1) valuesIn(`${parcels[0]!.id} ${parcels[0]!.label}`).ids.forEach((id) => known.ids.add(id));
  const unsupported = unsupportedValues(valuesIn(text), known);
  return unsupported.length > 0 ? `contains ${unsupported.join(", ")}, not found in the cited evidence` : null;
}

/** The same for evidence the model says is missing. It cites nothing, so its values may come from anywhere in the pack. */
export function gapProblem(gap: string, pack: EvidencePack): string | null {
  const known = [...pack.facts.map(factText), ...pack.passages.map(passageText), ...pack.missing, pack.question, pack.asOf].join(" \n ");
  const unsupported = unsupportedValues(valuesIn(gap), evidenceValues(known, pack));
  return unsupported.length > 0 ? `contains ${unsupported.join(", ")}, not found in the evidence` : null;
}
