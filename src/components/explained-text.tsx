import type { ReactNode } from "react";
import { plainDates } from "./wording.ts";

/** Words from the records that a reader new to property may not know. */
export const meanings: Record<string, string> = {
  "parcel": "The records' word for a piece of land, with whatever stands on it.",
  "zoning": "City rules on what a piece of land may be used for.",
  "mixed use": "A building with homes above ground-floor shops or offices.",
  "multifamily residential": "A building with several homes and no shops on the ground floor.",
  "by right": "Allowed without asking for a special permit.",
  "conditional": "Allowed only if the city's planning board gives a permit.",
  "nonconforming use": "A use that new rules no longer allow, but that may go on because it was there before.",
  "lien": "A creditor's claim on a property. If the debt isn't paid, the creditor may be able to take or sell the property.",
  "affiliate": "Another company in the same group.",
  "covenant": "A promise recorded against a property that limits its use. It can bind later owners too.",
  "vapor barrier": "A sealed layer under a building that keeps gas in the ground from getting in.",
  "sub-slab venting system": "Pipes under the floor that lead gas in the ground away from the building.",
  "trichloroethylene": "An industrial solvent that is harmful to breathe. It can rise from the ground as a gas.",
  "screening level": "The amount above which a substance in soil or air needs a closer look.",
  "mitigation": "Work that removes a danger or keeps people safe from it.",
  "ordinance": "A law passed by a city.",
};
const terms = Object.keys(meanings).sort((a, b) => b.length - a.length);
const anyTerm = new RegExp(`(?<![\\w-])(${terms.join("|").replaceAll(" ", "[ -]")})(?:s|es)?(?![\\w-])`, "gi");

const termOf = (match: RegExpMatchArray) => {
  const word = match[1]!.toLowerCase();
  return word in meanings ? word : word.replaceAll("-", " ");
};
export const termsIn = (text: string) => [...text.matchAll(anyTerm)].map(termOf);

interface Props {
  text: string;
  /** Terms already explained above. Each gets a button once, or the text would be mostly buttons. */
  known: string[];
  onTerm: (term: string) => void;
}

/** Text with dates in words, and a button on the first use of each term that needs explaining. */
export function ExplainedText({ text, known, onTerm }: Props) {
  const plain = plainDates(text);
  const seen = new Set(known);
  const parts: ReactNode[] = [];
  let end = 0;
  for (const match of plain.matchAll(anyTerm)) {
    const term = termOf(match);
    if (seen.has(term)) continue;
    seen.add(term);
    parts.push(plain.slice(end, match.index), (
      <button key={match.index} type="button" aria-haspopup="dialog" className="inline border-b-2 border-dotted border-brand p-0 text-left font-semibold" onClick={() => onTerm(term)}>{match[0]}</button>
    ));
    end = match.index + match[0].length;
  }
  return <>{parts}{plain.slice(end)}</>;
}
