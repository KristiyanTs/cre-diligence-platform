"use client";
import type { Core, EventObject, StylesheetJson } from "cytoscape";
import { useEffect, useRef, useState } from "react";
import type { GraphView } from "../server/contract.ts";
import { buttonStyle } from "./ui.tsx";
import { edgeLabel, nodeLabel, nodeLook } from "./wording.ts";

interface Props {
  graph: GraphView;
  /** Records behind the open source. The rest is dimmed. */
  highlighted: string[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}

/** Above this many lines, only parcels and marked items carry a name until the analyst zooms in. */
export const maxLabelledEdges = 20;

const style: StylesheetJson = [
  { selector: "node", style: {
    label: "data(label)", "background-color": "data(color)", shape: "data(shape)" as "ellipse", width: 26, height: 26,
    "font-size": 12, color: "#1b1a3a", "text-wrap": "wrap", "text-max-width": "120px", "text-valign": "bottom", "text-margin-y": 4,
    "text-background-color": "#ffffff", "text-background-opacity": 0.85,
  } },
  { selector: "edge", style: {
    width: 1.5, "line-color": "#64748b", "target-arrow-color": "#64748b", "target-arrow-shape": "triangle", "curve-style": "bezier",
    "font-size": 11, color: "#5c5b78", "text-background-color": "#ffffff", "text-background-opacity": 0.9, "text-background-padding": "2px",
  } },
  { selector: ".crowded", style: { "min-zoomed-font-size": 9 } },
  { selector: "node.crowded[type = 'parcel']", style: { "min-zoomed-font-size": 0, "font-weight": "bold", width: 40, height: 40 } },
  { selector: "edge.labelled, edge.marked, edge.selected", style: { label: "data(label)", "min-zoomed-font-size": 0 } },
  { selector: ".dimmed", style: { opacity: 0.45 } },
  { selector: "node.marked, node.selected", style: { "min-zoomed-font-size": 0, "border-width": 4, "border-color": "#2f5bff" } },
  { selector: "edge.marked, edge.selected", style: { width: 4, "line-color": "#2f5bff", "target-arrow-color": "#2f5bff" } },
];

/** Names shrink with the diagram. This enlarges them again, so they stay about 10 to 12 pixels when zoomed out. */
function keepNamesReadable(core: Core) {
  const zoom = core.zoom();
  const size = Math.max(12, 10 / zoom);
  core.nodes(".labelled, [type = 'parcel']").style({ "font-size": size, "text-max-width": `${size * 9}px` });
  core.edges(".labelled").style("font-size", Math.max(11, 9 / zoom));
}

export function GraphCanvas({ graph, highlighted, selectedId, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [cy, setCy] = useState<Core | null>(null);

  useEffect(() => {
    let core: Core | null = null;
    let stopped = false;
    void import("cytoscape").then(({ default: cytoscape }) => {
      if (stopped || !container.current) return;
      const size = graph.edges.length <= maxLabelledEdges ? "labelled" : "crowded";
      core = cytoscape({
        container: container.current, style, minZoom: 0.05, maxZoom: 1.6,
        // Scrolling the page must not zoom the diagram. The buttons below do that.
        userZoomingEnabled: false,
        elements: [
          ...graph.nodes.map((node) => ({ group: "nodes" as const, classes: size, data: { id: node.id, type: node.type, label: nodeLabel(node), ...nodeLook[node.type] } })),
          ...graph.edges.map((edge) => ({
            group: "edges" as const, classes: size,
            data: { id: edge.id, source: edge.from, target: edge.to, label: edgeLabel(edge) },
          })),
        ],
        layout: { name: "cose", animate: false, nodeDimensionsIncludeLabels: true, idealEdgeLength: () => 110, nodeRepulsion: () => 40000, padding: 20 },
      });
      // Turns a tall layout on its side in a wide panel, and the reverse, to keep names large.
      const { w, h } = core.elements().boundingBox();
      if (h > w !== core.height() > core.width()) core.nodes().positions((node) => ({ x: node.position("y"), y: node.position("x") }));
      core.fit(undefined, 20);
      keepNamesReadable(core);
      core.on("zoom", () => { if (core) keepNamesReadable(core); });
      // The resize event is delayed and can arrive after the diagram was removed.
      core.on("resize", () => { if (core && !core.destroyed()) core.fit(undefined, 20); });
      setCy(core);
    });
    return () => {
      stopped = true;
      core?.destroy();
    };
  }, [graph]);

  useEffect(() => {
    if (!cy || cy.destroyed()) return;
    const onTap = (event: EventObject) => onSelect(event.target === cy ? null : event.target.id());
    cy.on("tap", onTap);
    return () => { cy.off("tap", onTap); };
  }, [cy, onSelect]);

  useEffect(() => {
    if (!cy || cy.destroyed()) return;
    cy.elements().removeClass("marked dimmed selected");
    const marked = cy.elements().filter((element) => highlighted.includes(element.id()));
    if (marked.nonempty()) {
      marked.addClass("marked");
      cy.elements().not(marked).addClass("dimmed");
    }
    const selected = cy.elements().filter((element) => element.id() === selectedId);
    selected.removeClass("dimmed").addClass("selected");
    const inFocus = selected.nonempty() ? selected.closedNeighborhood().union(selected.connectedNodes()) : marked;
    const isCrowded = cy.elements(".crowded").nonempty();
    if (isCrowded && inFocus.nonempty()) cy.fit(inFocus, 50);
  }, [cy, highlighted, selectedId]);

  const zoom = (factor: number) =>
    cy?.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });

  return (
    <div>
      <div
        ref={container} role="img" className="h-80 w-full rounded-2xl border border-line bg-white lg:h-[26rem]"
        aria-label={`Diagram of ${graph.nodes.length} records and ${graph.edges.length} relationships. The lists below hold the same information.`}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className={buttonStyle} onClick={() => zoom(1.3)}>Zoom in</button>
        <button type="button" className={buttonStyle} onClick={() => zoom(1 / 1.3)}>Zoom out</button>
        <button type="button" className={buttonStyle} onClick={() => cy?.fit(undefined, 20)}>Fit</button>
      </div>
    </div>
  );
}
