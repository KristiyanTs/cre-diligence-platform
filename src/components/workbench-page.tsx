"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { DocumentSource, Use } from "../core/registry.ts";
import type { Fact, GraphView, Passage, PropertyDetail, PropertyRow, PropertySummary, QueryResponse, Topic } from "../server/contract.ts";
import type { Answer } from "./answer-page.tsx";
import { askQuestion, loadProperty, loadStatus, type AskedQuestion, type ListFilter } from "./api-client.ts";
import { AskBox, type ExampleQuestion } from "./ask-box.tsx";
import { BuildingArt } from "./building-art.tsx";
import { meanings } from "./explained-text.tsx";
import { Icon } from "./icons.tsx";
import { everything, ListPage, listTitleId, mainProblem, rowId, type OpenProperty, type ShownPage } from "./list-page.tsx";
import { moveDrawing } from "./motion.ts";
import { ProofButtons } from "./proof-button.tsx";
import { namesOfUses, problemsOf, verdictOnUse } from "./property-wording.ts";
import { Sheet } from "./sheet.tsx";
import type { OpenSource } from "./source-sheet.tsx";
import { PauseButton, Road } from "./street.tsx";
import { Advice, Failure, Notice, buttonStyle, pageWidth, primaryStyle } from "./ui.tsx";
import { UseTimeline, WhoSaysWhat } from "./use-detail.tsx";
import { messageOf, useLoaded } from "./use-loaded.ts";
import { usePlace } from "./use-place.ts";
import { formatLongDate, issuePlace, statusLabel } from "./wording.ts";

// The first screen needs none of these. They load after it, before anyone opens a property.
const AnswerPage = dynamic(() => import("./answer-page.tsx").then((m) => m.AnswerPage));
const GraphPanel = dynamic(() => import("./graph-panel.tsx").then((m) => m.GraphPanel));
const PropertyPanel = dynamic(() => import("./property-panel.tsx").then((m) => m.PropertyPanel));
const SourceSheet = dynamic(() => import("./source-sheet.tsx").then((m) => m.SourceSheet));
const loadScreens = () => Promise.all([import("./answer-page.tsx"), import("./graph-panel.tsx"), import("./property-panel.tsx"), import("./source-sheet.tsx")]);

/** `use` is the tile the question belongs to. */
export interface Example extends ExampleQuestion { use: Use | null }

type Opened = { kind: "source"; source: OpenSource; graph: GraphView | null } | { kind: "use"; use: Use } | { kind: "term"; term: string };

interface Diagram { open: boolean; fact: Fact | null; graph: GraphView | null }
const closedDiagram: Diagram = { open: false, fact: null, graph: null };

/** Never repeats after a reload, when older addresses are still in the browser's history. */
const newAnswerId = () => Date.now().toString(36);

const announcement = (answer: Answer) =>
  answer.state === "loading" ? "Working on the answer."
    : answer.state === "cancelled" ? "Question stopped."
    : answer.state === "ready" ? `Answer ready: ${statusLabel(answer.response)}.` : "";

/** The one property an answer is about, when its question named another one than the page shows. */
function namedProperty({ pack }: QueryResponse): string | null {
  const named = pack.entities.filter((e) => e.type === "parcel");
  return named.length === 1 ? named[0]!.id : null;
}

export function WorkbenchPage({ examples }: { examples: Example[] }) {
  const [status, retryStatus] = useLoaded("status", loadStatus);
  useEffect(() => {
    const timer = setTimeout(() => void loadScreens().catch(() => {}), 1500);
    return () => clearTimeout(timer);
  }, []);
  const [place, go] = usePlace();
  /** Kept here, so the list is as it was left when a property is closed. */
  const [filter, setFilter] = useState<ListFilter>(everything);
  const [lastList, setLastList] = useState<ShownPage | null>(null);
  const [paused, setPaused] = useState(false);
  /** Properties opened before appear at once when the reader goes back to them. */
  const [known, setKnown] = useState<Record<string, PropertyDetail>>({});
  /** A property asked for twice while it loads is fetched once. */
  const inFlight = useRef(new Map<string, Promise<PropertyDetail>>());
  const load = useCallback((parcelId: string) => {
    const pending = inFlight.current.get(parcelId);
    if (pending) return pending;
    const loading = loadProperty(parcelId).then((detail) => {
      setKnown((all) => ({ ...all, [parcelId]: detail }));
      return detail;
    }).finally(() => inFlight.current.delete(parcelId));
    inFlight.current.set(parcelId, loading);
    return loading;
  }, []);
  /** The row clicked, shown in outline while its property loads. */
  const [opening, setOpening] = useState<PropertyRow | null>(null);
  /** Kept for the Back button, which can return to any of them. Gone after a reload, so a link never runs a paid question. */
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  // A dialog or a marked diagram belongs to the place it was opened in. After a step back it is gone.
  const here = place ? `${place.parcelId} ${place.answer}` : "";
  const [openedAt, setOpenedAt] = useState<{ here: string; opened: Opened } | null>(null);
  const opened = openedAt?.here === `${here} ${place?.topic}` ? openedAt.opened : null;
  const setOpened = (next: Opened | null) => setOpenedAt(next && { here: `${here} ${place?.topic}`, opened: next });
  const [diagramAt, setDiagramAt] = useState<{ here: string; diagram: Diagram } | null>(null);
  const diagram = diagramAt?.here === here ? diagramAt.diagram : closedDiagram;
  const setDiagram = (next: Diagram) => setDiagramAt({ here, diagram: next });
  const running = useRef<AbortController | null>(null);
  const diagramPlace = useRef<HTMLDivElement>(null);
  const drawing = useRef<HTMLDivElement>(null);
  const propertyHeading = useRef<HTMLHeadingElement>(null);
  const answerHeading = useRef<HTMLHeadingElement>(null);
  const [lastTopic, setLastTopic] = useState<Topic>("build");

  // Without an answer to show, the property it was about is shown.
  const answer = place?.answer ? answers[place.answer] ?? null : null;
  const answerId = answer && place!.answer;
  const response = answer?.state === "ready" ? answer.response : null;
  // A question can name another property. The next one is then about that property too.
  const parcelId = (response && namedProperty(response)) ?? place?.parcelId ?? null;
  const detail = parcelId ? known[parcelId] ?? null : null;
  const [loading, retryProperty] = useLoaded(detail ? null : parcelId, load);
  const property = detail?.summary ?? null;

  const screen = !place ? "list" : answerId ? `answer ${answerId}` : `property ${place.parcelId}`;
  /** How far down the reader was on each screen, to return to. */
  const scrolls = useRef<Record<string, number>>({});
  const last = useRef({ screen, parcelId });
  const awaitsFocus = useRef(false);
  useEffect(() => {
    const remember = () => { scrolls.current[last.current.screen] = window.scrollY; };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);
  // The button or link just used is gone, so the focus moves to the new heading, and back to the property's line when its page is closed.
  useLayoutEffect(() => {
    const before = last.current;
    last.current = { screen, parcelId };
    if (before.screen === screen) return;
    window.scrollTo(0, scrolls.current[screen] ?? 0);
    if (screen === "list") (document.getElementById(rowId(before.parcelId ?? "")) ?? document.getElementById(listTitleId))?.focus({ preventScroll: true });
    if (screen.startsWith("property")) {
      propertyHeading.current?.focus({ preventScroll: true });
      // Still loading. The heading takes the focus when it appears.
      awaitsFocus.current = !propertyHeading.current;
    }
  }, [screen, parcelId]);
  useEffect(() => {
    if (!property || !awaitsFocus.current) return;
    awaitsFocus.current = false;
    propertyHeading.current?.focus({ preventScroll: true });
  }, [property]);
  useEffect(() => {
    if (answer) answerHeading.current?.focus({ preventScroll: true });
  }, [answer]);
  useEffect(() => {
    document.title = property ? `${property.parcel.address} | Property check` : "Property check";
  }, [property]);

  const latest = useRef("");
  const open: OpenProperty = async (row, kind, from) => {
    latest.current = row.id;
    const target = { parcelId: row.id, topic: mainProblem(row, kind)?.topic ?? "build", answer: null };
    delete scrolls.current[`property ${row.id}`];
    // A quick load lets the drawing grow into the property's page. A slow one opens the page at once, in outline.
    if (!known[row.id]) {
      const quick = await Promise.race([Promise.all([load(row.id), loadScreens()]).then(() => true, () => true), new Promise<false>((done) => setTimeout(() => done(false), 250))]);
      if (latest.current !== row.id) return;
      if (!quick) {
        setOpening(row);
        go(target);
        return;
      }
    }
    moveDrawing(from, () => go(target), () => drawing.current?.querySelector("svg") ?? null);
  };
  function showList() {
    latest.current = "";
    moveDrawing(drawing.current?.querySelector("svg") ?? null, () => go(null), () => document.getElementById(rowId(parcelId ?? ""))?.querySelector("svg") ?? null);
  }

  async function ask(asked: AskedQuestion, id = newAnswerId()) {
    // One question at a time. An earlier one still running is stopped.
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    if (!answer) setLastTopic(place!.topic);
    setOpened(null);
    const save = (next: Answer) => setAnswers((all) => ({ ...all, [id]: next }));
    setAnswers((all) => Object.fromEntries(Object.entries(all).map(([key, a]) => [key, a.state === "loading" ? { state: "cancelled", asked: a.asked } : a])));
    save({ state: "loading", asked });
    go({ parcelId: asked.parcelId, topic: place!.topic, answer: id });
    try {
      const reply = await askQuestion(asked, controller.signal);
      const named = namedProperty(reply);
      if (named && !known[named]) await load(named).catch(() => {});
      if (!controller.signal.aborted) save({ state: "ready", asked, response: reply });
    } catch (error) {
      if (!controller.signal.aborted) save({ state: "failed", asked, message: messageOf(error) });
    }
  }

  function cancel() {
    if (answer?.state !== "loading") return;
    running.current?.abort();
    setAnswers({ ...answers, [answerId!]: { state: "cancelled", asked: answer.asked } });
  }

  const choose = (parcelId: string, topic: Topic) => go({ parcelId, topic, answer: null });

  const ownGraph = response?.graph ?? (answer ? null : property?.graph ?? null);
  const openFact = (fact: Fact, graph: GraphView | null = ownGraph) => {
    // A statement on one page needs no list of records: the page itself is the proof.
    const [only, ...others] = fact.sources;
    const source: OpenSource = only?.kind === "document" && others.length === 0
      ? { kind: "page", docId: only.docId, page: only.page, quote: only.quote, passage: null } : { kind: "fact", fact };
    setOpened({ kind: "source", source, graph });
  };
  const openPassage = (passage: Passage, quote: string | null = null) =>
    setOpened({ kind: "source", source: { kind: "page", docId: passage.docId, page: passage.page, quote, passage }, graph: null });
  const openPage = ({ docId, page, quote }: DocumentSource) => setOpened({ kind: "source", source: { kind: "page", docId, page, quote, passage: null }, graph: null });

  function openCitation(id: string, quote: string | null) {
    const fact = response?.pack.facts.find((f) => f.id === id);
    const passage = response?.pack.passages.find((p) => p.id === id);
    if (fact) openFact(fact);
    else if (passage) openPassage(passage, quote);
  }

  function showInDiagram(fact: Fact) {
    setDiagram({ open: true, fact, graph: opened?.kind === "source" ? opened.graph : null });
    setOpened(null);
    // After the dialog has closed and given the focus back.
    requestAnimationFrame(() => {
      diagramPlace.current?.focus({ preventScroll: true });
      diagramPlace.current?.scrollIntoView({ block: "start" });
    });
  }

  const closeOpened = useCallback(() => setOpenedAt(null), []);
  const recordsDate = status.state === "ready" ? status.value.asOf : "";
  const ownExamples = examples.filter((e) => property && e.question.includes(property.parcel.label));
  const shownGraph = diagram.graph ?? ownGraph;
  const askBox = property && (
    <AskBox
      // A new property starts with an empty box.
      key={property.parcel.id} address={property.parcel.address} recordsDate={recordsDate}
      examples={ownExamples.filter((e) => !answer || answer.asked.question !== e.question)} onAsk={(question, asOf) => void ask({ question, asOf, parcelId: property.parcel.id })}
    />
  );
  const diagramPanel = shownGraph && parcelId && (
    <div ref={diagramPlace} tabIndex={-1} role="group" aria-label="Diagram of the records" className="scroll-mt-4">
      <GraphPanel
        // Another property or answer starts with its own records and no selection.
        key={`${here} ${diagram.fact?.id}`}
        graph={shownGraph} parcelId={parcelId} name={answer && !diagram.graph ? "This answer" : "The main records"} open={diagram.open} onToggle={(open) => setDiagram({ open, fact: null, graph: null })}
        evidence={diagram.fact?.evidence ?? null} onOpenPage={openPage}
      />
    </div>
  );

  return (
    <>
      <header className="border-b border-line bg-white">
        <div className={`${pageWidth} flex min-h-16 items-center justify-between gap-3`}>
          <button
            type="button" className="flex min-h-11 shrink-0 items-center gap-2.5 text-lg font-extrabold whitespace-nowrap"
            onClick={() => { scrolls.current.list = 0; setFilter(everything); if (place) showList(); else window.scrollTo(0, 0); }}
          >
            <span className="rounded-[11px] bg-brand p-1.5 text-white"><Icon name="home" /></span>Property check
          </button>
          <p className="text-right text-[13px] leading-tight text-soft sm:text-[15px]">{recordsDate && `Records checked ${formatLongDate(recordsDate)}`}</p>
        </div>
      </header>
      <p role="status" className="sr-only">{answer ? announcement(answer) : ""}</p>
      <main>
        {!place && <ListPage filter={filter} onFilter={setFilter} last={lastList} onLoaded={setLastList} paused={paused} onPause={setPaused} onOpen={(...args) => void open(...args)} />}
        {place && !property && (opening?.id === parcelId && loading.state !== "failed" ? <OpeningOutline row={opening} onBack={showList} /> : (
          <div className={`${pageWidth} space-y-5 py-8`}>
            <button type="button" className={buttonStyle} onClick={showList}><Icon name="back" className="size-5" />Back to the list</button>
            {loading.state === "failed" ? <Failure message={loading.message} onRetry={retryProperty} /> : <p role="status">Opening the property…</p>}
          </div>
        ))}
        {place && property && answer && (
          <div className={pageWidth}>
            <AnswerPage shownAs={examples.find((e) => e.question === answer.asked.question)?.label}
              answer={answer} property={property} heading={answerHeading} usesModel={status.state === "ready" && status.value.mode === "live"}
              onBack={() => choose(property.parcel.id, lastTopic)} onOpen={openCitation} onOpenRisk={(fact, graph) => openFact(fact, graph)}
              onTerm={(term) => setOpened({ kind: "term", term })} onRetry={(asked) => void ask(asked, answerId!)} onCancel={cancel}
            />
            {response && diagramPanel}
            {askBox}
          </div>
        )}
        {place && property && detail && !answer && (
          <>
            <PropertyHead property={property} heading={propertyHeading} drawing={drawing} onBack={showList} paused={paused} onPause={setPaused} />
            <div className={`${pageWidth} pt-5`}>
              <PropertyPanel
                property={property} detail={detail} topic={place.topic} onTopic={(topic) => choose(place.parcelId, topic)}
                onOpenFact={openFact} onOpenPassage={openPassage} onOpenUse={(use) => setOpened({ kind: "use", use })}
              />
              {askBox}
              {diagramPanel}
            </div>
          </>
        )}
      </main>
      <footer className={`${pageWidth} mt-10 mb-9 text-center text-[15px] text-soft`}>
        {status.state === "failed" && <div className="mb-5 text-left text-ink"><Failure message={`We don't know whether every record could be read. ${status.message}`} onRetry={retryStatus} /></div>}
        {status.state === "ready" && status.value.issues.length > 0 && (
          <div className="mb-5 text-left text-ink">
            <Notice tone="warning" title={`${status.value.issues.length} ${status.value.issues.length === 1 ? "problem" : "problems"} in the loaded records`}>
              <p>Results that depend on these records may be incomplete.</p>
              <details className="mt-1">
                <summary className="py-2 font-semibold">Show the problems</summary>
                <ul className="list-disc space-y-1 pl-5">{status.value.issues.map((issue, i) => <li key={i}>{issuePlace(issue)}: {issue.message}</li>)}</ul>
              </details>
            </Notice>
          </div>
        )}
        <p>A property can have risks these records don&apos;t show. This doesn&apos;t replace a lawyer or surveyor.</p>
        {status.state === "ready" && (
          <p className="mt-1">
            The checks come from the records by fixed rules, without AI. {aiText[status.value.mode](status.value.model)}
            {status.value.search === "keyword_only" && " Documents are searched by matching words only."}
          </p>
        )}
      </footer>

      {opened?.kind === "source" && <SourceSheet source={opened.source} graph={opened.graph} onOpenPage={openPage} onShowInDiagram={showInDiagram} onClose={closeOpened} />}
      {opened?.kind === "term" && <Sheet title={opened.term.charAt(0).toUpperCase() + opened.term.slice(1)} onClose={closeOpened}><p>{meanings[opened.term]}</p></Sheet>}
      {opened?.kind === "use" && property && (
        <UseSheet
          property={property} use={opened.use} example={ownExamples.find((e) => e.use === opened.use) ?? null} onOpenFact={openFact} onClose={closeOpened}
          onAsk={(question) => void ask({ question, asOf: "", parcelId: property.parcel.id })}
        />
      )}
    </>
  );
}

/** The property's page in outline, from what its row in the list already says, while the rest loads. */
function OpeningOutline({ row, onBack }: { row: PropertyRow; onBack: () => void }) {
  const block = "rounded-3xl bg-white motion-safe:animate-pulse";
  return (
    <>
      <div className="relative overflow-x-clip bg-linear-to-b from-[#cfe6ff] to-[#eaf5ff] to-80%">
        <div className={`${pageWidth} grid items-end gap-x-6 pt-4 sm:grid-cols-[minmax(0,1fr)_200px] lg:grid-cols-[minmax(0,1fr)_300px]`}>
          <div className="sm:pb-7">
            <button type="button" className={buttonStyle} onClick={onBack}><Icon name="back" className="size-5" />Back to the list</button>
            <h1 className="mt-5 text-[34px] leading-none font-extrabold tracking-tight text-balance wrap-anywhere sm:text-[44px] lg:text-[52px]">{row.address}</h1>
            <p role="status" className="mt-2.5 text-[17px] text-[#3b3b63] sm:text-[19px]"><span className="inline-block first-letter:uppercase">{row.use}</span> · Loading its records…</p>
          </div>
          <BuildingArt use={row.use} className="mx-auto mt-3 block w-[190px] opacity-70 motion-safe:animate-pulse sm:w-full" />
        </div>
        <Road traffic={2} />
      </div>
      <div aria-hidden="true" className={`${pageWidth} py-6`}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <div key={i} className={`h-24 ${block}`} />)}</div>
        <div className={`mt-4 h-64 ${block}`} />
      </div>
    </>
  );
}

interface HeadProps { property: PropertySummary; heading: RefObject<HTMLHeadingElement | null>; drawing: RefObject<HTMLDivElement | null>; onBack: () => void; paused: boolean; onPause: (paused: boolean) => void }

function PropertyHead({ property, heading, drawing, onBack, paused, onPause }: HeadProps) {
  const { id, label, address, existingUse } = property.parcel;
  const { length } = problemsOf(property);
  return (
    <div className={`relative overflow-x-clip bg-linear-to-b from-[#cfe6ff] to-[#eaf5ff] to-80% ${paused ? "street-paused" : ""}`}>
      <div className={`${pageWidth} grid items-end gap-x-6 pt-4 sm:grid-cols-[minmax(0,1fr)_200px] lg:grid-cols-[minmax(0,1fr)_300px]`}>
        <div className="sm:pb-7">
          <button type="button" className={buttonStyle} onClick={onBack}><Icon name="back" className="size-5" />Back to the list</button>
          <h1 ref={heading} tabIndex={-1} className="mt-5 text-[34px] leading-none font-extrabold tracking-tight text-balance wrap-anywhere sm:text-[44px] lg:text-[52px]">{address}</h1>
          <p className="mt-2.5 text-[17px] text-[#3b3b63] sm:text-[19px]">
            <span className="inline-block first-letter:uppercase">{existingUse}</span> · {label} ({id}) · {length === 0 ? "nothing serious found" : `${length} ${length === 1 ? "thing" : "things"} to check`}
          </p>
        </div>
        <div ref={drawing}><BuildingArt use={existingUse} className="mx-auto mt-3 block w-[190px] sm:w-full" /></div>
      </div>
      <Road traffic={2} />
      <PauseButton paused={paused} onPause={onPause} />
    </div>
  );
}

const aiText = {
  live: (model: string | null) => `AI model for questions: ${model ?? "unnamed"}.`,
  recorded: () => "Questions use saved AI answers.",
  no_model: () => "No AI is set up, so questions are answered with the matching records.",
};

interface UseSheetProps { property: PropertySummary; use: Use; example: Example | null; onOpenFact: (fact: Fact) => void; onAsk: (question: string) => void; onClose: () => void }

/** Why one use is allowed or not, from the records alone. */
function UseSheet({ property, use, example, onOpenFact, onAsk, onClose }: UseSheetProps) {
  const finding = property.uses.find((u) => u.use === use)!;
  const verdict = verdictOnUse(finding);
  return (
    <Sheet title={`${namesOfUses[use].name}: ${verdict.title.charAt(0).toLowerCase()}${verdict.title.slice(1)}`} subtitle={property.parcel.address} onClose={onClose}>
      <p>{verdict.text}</p>
      <WhoSaysWhat finding={finding} property={property} />
      <UseTimeline finding={finding} />
      {verdict.advice && <Advice text={verdict.advice} />}
      <ProofButtons facts={finding.facts} graph={property.graph} onOpen={onOpenFact} />
      {example && <button type="button" className={`mt-5 ${primaryStyle}`} onClick={() => onAsk(example.question)}>Read the detailed answer<Icon name="next" className="size-5" /></button>}
    </Sheet>
  );
}
