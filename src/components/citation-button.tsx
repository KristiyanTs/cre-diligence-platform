import type { QueryResponse } from "../server/contract.ts";
import { Icon } from "./icons.tsx";
import { numberRepeats, passagePlace, plainDates, sourceLabels } from "./wording.ts";

export interface CitationProps {
  id: string;
  label: string;
  quote: string | null;
  numbers: Map<string, number>;
  response: Pick<QueryResponse, "pack" | "graph">;
  onOpen: (id: string, quote: string | null) => void;
}

/** The names on the buttons of one statement, in order. */
export function citationLabels(ids: string[], { pack, graph }: CitationProps["response"]): string[] {
  return numberRepeats(ids.map((id) => {
    const passage = pack.passages.find((p) => p.id === id);
    const fact = pack.facts.find((f) => f.id === id);
    return passage ? `${passage.documentTitle}, page ${passage.page}` : fact ? sourceLabels([fact], graph)[0]! : "";
  }));
}

/** A button named after a source that opens the record or page behind it. */
export function CitationButton({ id, label, quote, numbers, response: { pack }, onOpen }: CitationProps) {
  const passage = pack.passages.find((p) => p.id === id);
  const fact = pack.facts.find((f) => f.id === id);
  if (!passage && !fact) return <span className="font-semibold text-bad">[source missing]</span>;
  const detail = passage ? `${passagePlace(passage)}, ${passage.heading}` : plainDates(fact!.text);
  return (
    <button
      type="button" aria-label={`Source ${numbers.get(id)}, ${label}: ${detail}`}
      className="my-0.5 mr-1.5 inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border-2 border-line bg-white px-2.5 text-left text-sm leading-tight font-semibold text-brand-text hover:border-brand max-sm:min-h-11"
      onClick={() => onOpen(id, quote)}
    >
      <Icon name={passage || fact?.sources[0]?.kind === "document" ? "document" : "register"} className="size-4" />{label}
    </button>
  );
}
