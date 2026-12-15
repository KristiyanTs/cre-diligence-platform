import type { Fact, GraphView } from "../server/contract.ts";
import { Icon } from "./icons.tsx";
import { buttonStyle } from "./ui.tsx";
import { plainDates, sourceLabels } from "./wording.ts";

export type OpenFact = (fact: Fact) => void;

interface Props { facts: Fact[]; graph: GraphView; onOpen: OpenFact }

/** One button for each statement, named after the record or page behind it. */
export function ProofButtons({ facts, graph, onOpen }: Props) {
  const unique = [...new Map(facts.map((fact) => [fact.id, fact])).values()];
  if (unique.length === 0) return null;
  const names = sourceLabels(unique, graph);
  return (
    <div className="mt-4 flex flex-wrap items-center gap-2">
      <span className="text-[15px] text-soft">See the proof:</span>
      {unique.map((fact, i) => {
        const name = names[i]!;
        return (
          <button key={fact.id} type="button" className={buttonStyle} aria-label={`${name}: ${plainDates(fact.text)}`} onClick={() => onOpen(fact)}>
            <Icon name={fact.sources[0]?.kind === "document" ? "document" : "register"} className="size-5" />{name}
          </button>
        );
      })}
    </div>
  );
}
