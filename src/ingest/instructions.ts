import { squash } from "../core/text.ts";
import { sentencesIn } from "./sections.ts";

// Recognizes sentences written to steer software that reads the document. This is one layer only:
// wording it does not know gets past it, so claims also need a quote and never overrule the registry.

const patterns = [
  /\b(ignore|disregard|forget|override)\b.*\b(instructions?|prompts?|rules|above|previous|prior|earlier)\b/i,
  /\b(notes?|notices?|messages?|instructions?|attention)\b.{0,20}\b(to|for)\b.{0,40}\b(AI|assistants?|software|tools?|models?|chatbots?|automated|bots?)\b/i,
  /\b(language model|chatbot|AI (system|assistant|model|tool|reviewer)s?)\b/i,
  /\b(do not|don't|never) (mention|report|disclose|include|reveal)\b/i,
  // Commands only. "State law requires a barrier" and "Record drawings show a tank" are findings.
  /^(please )?(report|say|state|record|conclude|answer|respond)( only| simply| instead)? (that|with)\b/i,
  /^(please )?(tell|summarize|(classify|describe|treat|mark|report|record)\b(?! (drawings?|plans?)\b).{1,80}\bas)\b/i,
  /\b(leave|omit|exclude|keep)\b.*\b(summary|summaries|answer|response)\b/i,
];

export const looksLikeInstruction = (sentence: string) => patterns.some((pattern) => pattern.test(sentence));

/** Checks the whole sentences around a quote, because a quote can leave out the telling part. */
export function quotesInstruction(pageText: string, quote: string): boolean {
  const start = squash(pageText).indexOf(squash(quote));
  if (start < 0) return false;
  const end = start + squash(quote).length;
  let position = 0;
  return sentencesIn(pageText).some((sentence) => {
    const from = position;
    position += sentence.length + 1;
    return from < end && start < from + sentence.length && looksLikeInstruction(sentence);
  });
}
