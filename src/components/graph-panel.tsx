"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Evidence } from "../core/queries.ts";
import type { DocumentSource } from "../core/registry.ts";
import type { GraphView } from "../server/contract.ts";
import { loadConnected } from "./api-client.ts";
import { GraphCanvas, maxLabelledEdges } from "./graph-canvas.tsx";
import { Icon } from "./icons.tsx";
import { SourceLine } from "./source-line.tsx";
import { Card, Failure, Fields, Notice, buttonStyle, linkStyle } from "./ui.tsx";
import { useLoaded } from "./use-loaded.ts";
import { edgeDetails, edgeLabel, edgeSentence, nodeDetails, nodeLabel, nodeLook, nodeTypeText, plainId, type GraphNode } from "./wording.ts";

interface Props {
  /** The records behind the property or the answer on screen. */
  graph: GraphView;
  /** What `graph` covers, e.g. "This answer". */
  name: string;
  /** Whose connected records can be shown instead. */
  parcelId: string;
  open: boolean;
  onToggle: (open: boolean) => void;
  evidence: Evidence | null;
  onOpenPage: (source: DocumentSource) => void;
}

const nothing: string[] = [];

export function GraphPanel({ graph: ownGraph, name, parcelId, open, onToggle, evidence, onOpenPage }: Props) {
  const [showAll, setShowAll] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fullGraph, retry] = useLoaded(showAll ? parcelId : null, loadConnected);
  const graph = showAll ? (fullGraph.state === "ready" ? fullGraph.value : null) : ownGraph;

  const choose = (all: boolean) => {
    setShowAll(all);
    setSelectedId(null);
  };
  const choices = [{ all: false, text: name }, { all: true, text: "Everything connected to this property" }];
  return (
    <Card title="How the records connect">
      <p className="text-soft">See which company, debt, rule and document is linked to what.</p>
      <button type="button" aria-expanded={open} className={`mt-3 ${buttonStyle}`} onClick={() => onToggle(!open)}>
        <Icon name="network" className="size-5" />{open ? "Hide the diagram" : "Show the diagram"}
      </button>
      {open && (
        <div className="mt-4">
          <fieldset className="mb-3 flex flex-wrap gap-x-5">
            <legend className="sr-only">Records to show</legend>
            {choices.map(({ all, text }) => (
              <label key={text} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="graph-view" className="size-5 accent-brand" checked={showAll === all} onChange={() => choose(all)} />{text}
              </label>
            ))}
          </fieldset>
          {showAll && fullGraph.state === "loading" && <p role="status">Loading the connected records…</p>}
          {showAll && fullGraph.state === "failed" && <Failure message={fullGraph.message} onRetry={retry} />}
          {graph && graph.nodes.length === 0 && <p className="text-soft">No linked records belong to this answer.</p>}
          {graph && graph.nodes.length > 0 && (
            <GraphContent graph={graph} evidence={evidence} selectedId={selectedId} onSelect={setSelectedId} onOpenPage={onOpenPage} />
          )}
        </div>
      )}
    </Card>
  );
}

interface ContentProps {
  graph: GraphView;
  evidence: Evidence | null;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenPage: (source: DocumentSource) => void;
}

function GraphContent({ graph, evidence, selectedId, onSelect, onOpenPage }: ContentProps) {
  const details = useRef<HTMLDivElement>(null);
  // The lists below can be long, which leaves the details out of sight above them.
  useEffect(() => {
    if (selectedId) details.current?.scrollIntoView({ block: "nearest" });
  }, [selectedId]);
  const highlighted = useMemo(() => (evidence ? [...evidence.nodes, ...evidence.edges] : nothing), [evidence]);
  const shown = new Set([...graph.nodes, ...graph.edges].map((item) => item.id));
  const labels = new Map(graph.nodes.map((node) => [node.id, nodeLabel(node)]));
  const labelOf = (id: string) => labels.get(id) ?? "an unlisted record";
  const kinds = [...new Set(graph.nodes.map((node) => node.type))];

  const item = (id: string, text: string) => (
    <li key={id}>
      <button
        type="button" aria-pressed={selectedId === id} onClick={() => onSelect(id)}
        className={`w-full rounded-lg px-2 py-2 text-left hover:bg-paper aria-pressed:bg-brand-soft ${highlighted.includes(id) ? "font-semibold" : ""}`}
      >
        {text}{highlighted.includes(id) && " (marked)"}
      </button>
    </li>
  );
  return (
    <>
      {highlighted.some((id) => !shown.has(id)) && (
        <div className="mb-3"><Notice tone="warning"><p>Some records behind this source are not in this view. Choose everything connected to this property to see more.</p></Notice></div>
      )}
      <GraphCanvas graph={graph} highlighted={highlighted} selectedId={selectedId} onSelect={onSelect} />
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {kinds.map((kind) => <li key={kind} className="flex items-center gap-1.5"><Symbol kind={kind} />{nodeTypeText[kind]}</li>)}
      </ul>
      {graph.edges.length > maxLabelledEdges && (
        <p className="mt-2 text-sm text-soft">Zoom in to read every name. Drag to move around.</p>
      )}
      <div ref={details} aria-live="polite" className="mt-3 scroll-my-4">
        <SelectedRecord graph={graph} selectedId={selectedId} labelOf={labelOf} onOpenPage={onOpenPage} />
      </div>
      <details className="mt-3 text-sm">
        <summary className="py-2 font-semibold text-brand-text">Relationships as a list ({graph.edges.length})</summary>
        <ul className="mt-1">{graph.edges.map((edge) => item(edge.id, edgeSentence(edge, labelOf)))}</ul>
      </details>
      <details className="mt-2 text-sm">
        <summary className="py-2 font-semibold text-brand-text">Records as a list ({graph.nodes.length})</summary>
        <ul className="mt-1">{graph.nodes.map((node) => item(node.id, `${nodeTypeText[node.type]}: ${labelOf(node.id)}`))}</ul>
      </details>
    </>
  );
}

/** The same shapes the diagram draws, for the legend. */
const outlines: Record<GraphNode["type"], string> = {
  parcel: "1,1 15,1 15,15 1,15",
  company: "",
  name: "5,1 11,1 15,5 15,11 11,15 5,15 1,11 1,5",
  district: "4,2 12,2 16,8 12,14 4,14 0,8",
  use: "8,0 16,8 8,16 0,8",
  lien: "8,1 15,15 1,15",
  document: "8,0 16,6 13,15 3,15 0,6",
  claim: "0,1 8,5 16,1 8,15",
};

function Symbol({ kind }: { kind: GraphNode["type"] }) {
  const { color } = nodeLook[kind];
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
      {kind === "company" ? <circle cx="8" cy="8" r="7" fill={color} /> : <polygon points={outlines[kind]} fill={color} />}
    </svg>
  );
}

interface SelectedProps {
  graph: GraphView;
  selectedId: string | null;
  labelOf: (id: string) => string;
  onOpenPage: (source: DocumentSource) => void;
}

function SelectedRecord({ graph, selectedId, labelOf, onOpenPage }: SelectedProps) {
  const node = graph.nodes.find((n) => n.id === selectedId);
  const edge = graph.edges.find((e) => e.id === selectedId);
  const selected = node ?? edge;
  if (!selected) return <p className="text-sm text-soft">Select a record or a line to see its details and source.</p>;
  const title = node ? `${nodeTypeText[node.type]}: ${labelOf(node.id)}` : edge ? `${labelOf(edge.from)} ${edgeLabel(edge)} ${labelOf(edge.to)}` : "";
  const details = node ? nodeDetails(node) : edge ? edgeDetails(edge) : [];
  return (
    <div className="rounded-2xl bg-paper p-4 text-base">
      <h3 className="font-semibold">{title}</h3>
      <Fields fields={details}>
        <dt className="text-soft">Source</dt>
        <dd>
          {selected.source ? <SourceLine source={selected.source} onOpenPage={onOpenPage} />
            : node?.type === "document" ? <button type="button" className={linkStyle} onClick={() => onOpenPage({ kind: "document", docId: plainId(node.id), page: 1, quote: "" })}>Open the document</button>
            : "Select one of its lines to see the source."}
        </dd>
      </Fields>
    </div>
  );
}
