import type { ReactNode } from "react";
import type { DocumentSource } from "../core/registry.ts";
import type { Fact, GraphView } from "../server/contract.ts";
import { claimBehind, type FactGroup } from "./arrange-answer.ts";
import { formatDate, plainDates, plainId } from "./wording.ts";

interface Props {
  groups: FactGroup[];
  graph: GraphView;
  cite: (id: string) => ReactNode;
}

/** Several findings often come from one page. They are shown as quotes under its name, not as a full sentence each. */
function findingSource(fact: Fact, graph: GraphView): DocumentSource | null {
  const source = fact.sources[0];
  return claimBehind(fact, graph)?.kind === "finding" && source?.kind === "document" ? source : null;
}

function placeOf({ docId, page }: DocumentSource, graph: GraphView): string {
  const node = graph.nodes.find((n) => n.type === "document" && plainId(n.id) === docId);
  return node?.type === "document" ? `${node.title}, ${formatDate(node.issuedOn)}, page ${page}` : `${docId}, page ${page}`;
}

export function FactGroups({ groups, graph, cite }: Props) {
  return (
    <div className="space-y-4">
      {groups.map(({ title, facts }) => {
        const findings = facts.flatMap((fact) => {
          const source = findingSource(fact, graph);
          return source ? [{ fact, source, place: placeOf(source, graph) }] : [];
        });
        const sentences = facts.filter((fact) => !findings.some((finding) => finding.fact === fact));
        return (
          <div key={title}>
            <h4 className="mb-1 font-bold">{title}</h4>
            <ul className="space-y-3">
              {sentences.map((fact) => <li key={fact.id} className="wrap-anywhere">{plainDates(fact.text)} <div className="mt-0.5">{cite(fact.id)}</div></li>)}
              {[...new Set(findings.map(({ place }) => place))].map((place) => (
                <li key={place}>
                  {place} reports:
                  <ul className="mt-1 space-y-2 border-l-2 border-line pl-3">
                    {findings.filter((finding) => finding.place === place).map(({ fact, source }) => (
                      <li key={fact.id}><q>{source.quote.replace(/\s+/g, " ").trim()}</q> {cite(fact.id)}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
