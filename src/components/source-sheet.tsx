"use client";
import { useEffect, useRef } from "react";
import type { DocumentSource } from "../core/registry.ts";
import type { Fact, GraphView, Passage } from "../server/contract.ts";
import { loadDocument, pdfLink } from "./api-client.ts";
import { findQuote, type TextRange } from "./find-quote.ts";
import { Icon } from "./icons.tsx";
import { recordFields, recordTitle } from "./record-fields.ts";
import { Sheet } from "./sheet.tsx";
import { SourceLine } from "./source-line.tsx";
import { Failure, Fields, Notice, buttonStyle } from "./ui.tsx";
import { useLoaded } from "./use-loaded.ts";
import { formatDate, plainDates } from "./wording.ts";

export type OpenSource =
  | { kind: "fact"; fact: Fact }
  /** `quote` is exact text to highlight. Without one, the whole passage is highlighted, or nothing. */
  | { kind: "page"; docId: string; page: number; quote: string | null; passage: Passage | null };

interface Props {
  source: OpenSource;
  /** Holds every record behind the facts on the page. */
  graph: GraphView | null;
  onOpenPage: (source: DocumentSource) => void;
  /** Marks the records of a fact in the diagram on the page. */
  onShowInDiagram: (fact: Fact) => void;
  onClose: () => void;
}

export function SourceSheet({ source, graph, onOpenPage, onShowInDiagram, onClose }: Props) {
  return (
    <Sheet title={source.kind === "fact" ? "Source records" : "Source page"} onClose={onClose}>
      {source.kind === "page" ? <PageView source={source} /> : (
        <>
          <FactView fact={source.fact} graph={graph} onOpenPage={onOpenPage} />
          <button type="button" className={`mt-4 ${buttonStyle}`} onClick={() => onShowInDiagram(source.fact)}><Icon name="network" className="size-5" />Show in the diagram</button>
        </>
      )}
    </Sheet>
  );
}

function FactView({ fact, graph, onOpenPage }: { fact: Fact } & Pick<Props, "graph" | "onOpenPage">) {
  return (
    <>
      <p className="mb-3">{plainDates(fact.text)}</p>
      {fact.sources.length === 0 ? <p>No source record was given for this fact.</p> : (
        <ul className="space-y-3">
          {fact.sources.map((source, i) => (
            <li key={i} className="rounded-2xl bg-paper p-4 text-base">
              {source.kind === "registry" && (
                <>
                  <h3 className="font-bold">{recordTitle[source.file]} record {source.recordId}</h3>
                  {graph && <Fields fields={recordFields(source, fact.evidence, graph)} />}
                </>
              )}
              <p className={source.kind === "registry" ? "mt-2 text-sm text-soft" : ""}><SourceLine source={source} onOpenPage={onOpenPage} /></p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function rangeOf(text: string, { quote, passage }: Extract<OpenSource, { kind: "page" }>): TextRange | null {
  if (quote) return (passage && findQuote(text, quote, passage.start)) ?? findQuote(text, quote);
  return passage && text.slice(passage.start, passage.end) === passage.text ? { start: passage.start, end: passage.end } : null;
}

function PageView({ source }: { source: Extract<OpenSource, { kind: "page" }> }) {
  const [document, retry] = useLoaded(source.docId, loadDocument);
  const pageText = document.state === "ready" ? document.value.pages.find((p) => p.page === source.page)?.text : undefined;
  const range = pageText === undefined ? null : rangeOf(pageText, source);
  const marked = useRef<HTMLElement>(null);
  const start = range?.start;
  useEffect(() => {
    if (start !== undefined) marked.current?.scrollIntoView({ block: "nearest" });
  }, [start, source]);

  if (document.state === "loading") return <p role="status">Opening the page…</p>;
  if (document.state === "failed") return <Failure message={document.message} onRetry={retry} />;
  const { title, issuer, issuedOn, pages, textOnly } = document.value;
  return (
    <div className="text-base">
      <p className="font-bold">{title}</p>
      <p className="text-soft">{issuer}, {formatDate(issuedOn)}. Page {source.page} of {pages.length}.</p>
      {textOnly ? <p className="my-3 text-soft">Only the text of this document is on file.</p> : (
        <a className={`my-3 ${buttonStyle}`} href={pdfLink(source.docId, source.page)} target="_blank" rel="noopener noreferrer">
          <Icon name="document" className="size-5" />Open page {source.page} of the PDF (new tab)
        </a>
      )}
      {source.passage?.suspicious && (
        <Notice tone="warning"><p>The marked passage contains text that reads like an instruction to an AI. Do not treat it as a finding.</p></Notice>
      )}
      {pageText === undefined && <Notice tone="warning"><p>This page has no readable text.{!textOnly && " Check the PDF."}</p></Notice>}
      {pageText !== undefined && !range && (source.quote || source.passage) && (
        <Notice tone="warning"><p>The cited text was not found on this page. {textOnly ? "Do not rely on it." : "Check the PDF before relying on it."}</p></Notice>
      )}
      {pageText !== undefined && (
        <p className="mt-2 rounded-2xl bg-paper p-4 leading-relaxed whitespace-pre-line wrap-anywhere">
          {range ? (
            <>
              {pageText.slice(0, range.start)}
              <mark ref={marked} className="scroll-my-24 rounded bg-[#ffe38a] text-ink">{pageText.slice(range.start, range.end)}</mark>
              {pageText.slice(range.end)}
            </>
          ) : pageText}
        </p>
      )}
    </div>
  );
}
