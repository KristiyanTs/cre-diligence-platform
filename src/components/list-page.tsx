"use client";
import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { listSorts, problemKinds, type ProblemLevel, type PropertyPage, type PropertyRow } from "../server/contract.ts";
import { listPath, loadList, type ListFilter } from "./api-client.ts";
import { BuildingArt } from "./building-art.tsx";
import { Icon } from "./icons.tsx";
import { lookOfProblem, problemLooks } from "./problem-look.ts";
import { Road, Street } from "./street.tsx";
import { Failure, ToneIcon, buttonStyle, cardStyle, pageWidth } from "./ui.tsx";
import { isCalm } from "./motion.ts";
import { useLoaded } from "./use-loaded.ts";
import { placeLink } from "./use-place.ts";

export const everything: ListFilter = { text: "", kind: null, level: null, sort: "problems", page: 0 };

const levels: { level: ProblemLevel; text: string; color: string }[] = [
  { level: 2, text: "with a serious problem", color: "#d63a22" }, { level: 1, text: "with something to check", color: "#f0b429" }, { level: 0, text: "with nothing serious", color: "#22a878" },
];
const sortNames: Record<ListFilter["sort"], string> = { problems: "Most problems first", owed: "Most money owed", address: "Street name" };

const pageSize = 20;
const suggested = 5;
const number = (n: number) => n.toLocaleString("en-US");
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
/** Where the focus and the drawing return to when a property is closed. */
export const listTitleId = "list-title";
export const rowId = (parcelId: string) => `row-${parcelId}`;

/** Counts up once, when the first screen first appears. */
function Count({ value, animated }: { value: number; animated: boolean }) {
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (!animated || isCalm()) return;
    const start = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const done = Math.min(1, Math.max(0, now - start) / 900);
      setShown(done === 1 ? null : Math.round(value * (1 - (1 - done) ** 3)));
      if (done < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, animated]);
  return number(shown ?? value);
}

/** A page of the list with the filter that produced it, so a title never stands above another filter's results. */
export interface ShownPage { filter: ListFilter; page: PropertyPage }

export type OpenProperty = (row: PropertyRow, kind: ListFilter["kind"], drawing: Element | null) => void;

interface Props {
  filter: ListFilter;
  onFilter: (filter: ListFilter) => void;
  /** The last page shown, kept while the next one loads and while a property is open. */
  last: ShownPage | null;
  onLoaded: (shown: ShownPage) => void;
  paused: boolean;
  onPause: (paused: boolean) => void;
  onOpen: OpenProperty;
}

/** Every property on record: what is wrong with them as a whole, and a list to search, filter and open. */
export function ListPage({ filter, onFilter, last, onLoaded, paused, onPause, onOpen }: Props) {
  const [loaded, retry] = useLoaded(listPath(filter), loadList);
  const current = loaded.state === "ready" ? loaded.value : null;
  const shown = current ? { filter, page: current } : last;
  const page = shown?.page ?? null;
  // Only the very first page arrives with movement.
  const [isFirst] = useState(last === null);
  // A new filter or page slides in. Typing does not, or the list would never rest.
  const listKey = `${shown?.filter.kind} ${shown?.filter.level} ${shown?.filter.sort} ${page?.page}`;
  const [keyAtReturn] = useState(isFirst ? null : listKey);
  useEffect(() => {
    if (current) onLoaded({ filter, page: current });
  }, [current, filter, onLoaded]);

  const [typed, setTyped] = useState(filter.text);
  const [suggesting, setSuggesting] = useState(false);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => clearTimeout(waiting.current), []);

  const showResults = () => {
    setSuggesting(false);
    results.current?.scrollIntoView({ behavior: isCalm() ? "auto" : "smooth" });
  };
  function change(next: Partial<ListFilter>, scroll = false) {
    clearTimeout(waiting.current);
    if (next.text !== undefined) setTyped(next.text);
    onFilter({ ...filter, page: 0, ...next });
    if (scroll) showResults();
  }
  function type(text: string) {
    setTyped(text);
    setSuggesting(text.trim() !== "");
    clearTimeout(waiting.current);
    // One request when the typing pauses, not one for each letter.
    waiting.current = setTimeout(() => onFilter({ ...filter, text, kind: null, level: null, page: 0 }), 140);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    change({ text: typed });
    showResults();
  }

  if (!shown || !page) {
    return loaded.state === "failed" ? <div className={`${pageWidth} py-16`}><Failure message={loaded.message} onRetry={retry} /></div> : <ListLoading />;
  }
  const { totals, rows, found, street } = page;
  const isFiltered = filter.kind !== null || filter.level !== null || filter.text.trim() !== "";
  const { kind: shownKind, level: shownLevel, text: shownText } = shown.filter;
  const title = shownKind ? problemLooks[shownKind].name : shownLevel !== null ? `Properties ${levels.find((l) => l.level === shownLevel)!.text}`
    : shownText.trim() ? "Search results" : "All properties";
  const hasFailed = loaded.state === "failed";
  const isSettled = current !== null && typed === filter.text;

  return (
    <>
      <div className="bg-linear-to-b from-[#cfe6ff] to-[#eaf5ff] to-75%">
        <div className={`${pageWidth} pt-7 text-center sm:pt-9`}>
          <h1 className="text-[34px] leading-none font-extrabold tracking-tight text-balance sm:text-5xl lg:text-[56px]">Know the risks before you buy</h1>
          <p className="mx-auto mt-3 text-[17px] text-balance text-[#3b3b63] sm:text-[19px]">We checked {number(totals.all)} properties. Search for yours, or pick a problem below.</p>
          <form
            role="search" onSubmit={submit} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSuggesting(false); }}
            onKeyDown={(e) => { if (e.key === "Escape") setSuggesting(false); }}
            className="relative z-10 mx-auto mt-5 flex max-w-[680px] items-center gap-3 rounded-full border-2 border-edge bg-white py-1 pr-1.5 pl-5 text-left shadow-[0_10px_30px_#1b1a3a1f] focus-within:border-brand"
          >
            <Icon name="search" />
            <input
              ref={input} type="search" autoComplete="off" aria-label="Search by address, owner or parcel number" placeholder="Address, owner or parcel number" maxLength={200}
              value={typed} onChange={(e) => type(e.target.value)} onFocus={() => setSuggesting(typed.trim() !== "")}
              className="min-h-[50px] min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-soft [&::-webkit-search-cancel-button]:hidden"
            />
            {typed && <button type="button" aria-label="Clear the search" className="grid size-11 shrink-0 place-items-center rounded-full bg-plain-soft" onClick={() => { change({ text: "" }); setSuggesting(false); input.current?.focus(); }}><Icon name="cross" className="size-5" /></button>}
            {suggesting && isSettled && (
              <div className="absolute inset-x-0 top-[calc(100%+8px)] rounded-[22px] bg-white p-2 shadow-[0_18px_50px_#1b1a3a33]">
                {rows.slice(0, suggested).map((row) => (
                  <PropertyLink key={row.id} row={row} kind={null} onOpen={onOpen} className="flex min-h-13 items-center gap-3 rounded-2xl px-3 py-1.5 leading-tight hover:bg-brand-soft focus-visible:bg-brand-soft">
                    <BuildingArt use={row.use} className="h-[38px] w-11 shrink-0" />
                    <span><strong className="block">{row.address}</strong><span className="text-sm text-soft">{row.owner ?? "No owner on record"} · {row.problems[0]?.text ?? "Nothing serious found"}</span></span>
                  </PropertyLink>
                ))}
                {found > suggested && <button type="button" className="min-h-11 w-full rounded-2xl px-3 text-left font-semibold text-brand-text hover:bg-brand-soft" onClick={showResults}>Show all {number(found)} matches</button>}
                {found === 0 && <p className="p-3">No property matches “{typed.trim()}”. Try a street name or an owner.</p>}
              </div>
            )}
          </form>
        </div>
        <Street properties={street} busy={suggesting} paused={paused} onPause={onPause} onOpen={(row, drawing) => onOpen(row, null, drawing)} />
      </div>

      <div className={pageWidth}>
        <section aria-labelledby="glance" className={`${cardStyle} mt-[18px] py-4! sm:py-5!`}>
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5">
            <h2 id="glance" className="text-2xl leading-tight font-extrabold tracking-tight">All properties at a glance</h2>
            <div className="flex flex-wrap gap-2">
              {levels.map(({ level, text, color }) => {
                const selected = filter.level === level;
                return (
                  <button
                    key={level} type="button" aria-pressed={selected} onClick={() => change({ level: selected ? null : level, kind: null, text: "" }, !selected)}
                    className={`flex min-h-11 items-center gap-2 rounded-full border-2 px-3.5 text-left text-base leading-tight hover:border-brand ${selected ? "border-brand bg-brand-soft" : "border-line"}`}
                  >
                    <span className="size-3 shrink-0 rounded-full" style={{ background: color }} /><span><strong><Count value={totals.byLevel[level]} animated={isFirst} /></strong> {text}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div aria-hidden="true" className={`mt-3 flex h-4 gap-[3px] ${isFirst ? "bar-grows" : ""}`}>
            {levels.filter(({ level }) => totals.byLevel[level] > 0).map(({ level, color }) => <span key={level} className="min-w-1.5 rounded first:rounded-l-full last:rounded-r-full" style={{ flexGrow: totals.byLevel[level], flexBasis: 0, background: color }} />)}
          </div>
        </section>

        <div role="group" aria-label="Show one kind of problem" className="mt-3.5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {problemKinds.map((kind) => {
            const { name, icon, tone } = problemLooks[kind];
            const selected = filter.kind === kind;
            return (
              <button
                key={kind} type="button" aria-pressed={selected} onClick={() => change({ kind: selected ? null : kind, level: null, text: "" }, !selected)}
                className={`problem-tile grid grid-cols-[42px_minmax(0,1fr)] items-center gap-x-2.5 rounded-[18px] border-2 p-[11px] text-left leading-[1.15] ${selected ? "border-brand bg-brand text-white" : "border-line bg-white hover:border-brand"}`}
              >
                {selected ? <span className="grid size-[42px] place-items-center rounded-[13px] bg-white text-brand"><Icon name={icon} /></span> : <ToneIcon icon={icon} tone={tone} />}
                <span><strong className="block text-[22px] font-extrabold tracking-tight"><Count value={totals.byKind[kind]} animated={isFirst} /></strong><span className="text-sm">{name}</span></span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 mb-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id={listTitleId} ref={results} tabIndex={-1} className="scroll-mt-4 text-2xl leading-tight font-extrabold tracking-tight">{hasFailed ? "The list could not be loaded" : `${title}: ${number(found)}`}</h2>
          <div className="flex flex-wrap items-center gap-3">
            {isFiltered && <button type="button" className={buttonStyle} onClick={() => change({ text: "", kind: null, level: null })}>Show all</button>}
            <label className="text-[15px] text-soft">Sort by
              <select value={filter.sort} onChange={(e) => change({ sort: e.target.value as ListFilter["sort"] })} className="ml-2 min-h-11 rounded-full border-2 border-line bg-white pr-2 pl-3 font-semibold text-ink">
                {listSorts.map((sort) => <option key={sort} value={sort}>{sortNames[sort]}</option>)}
              </select>
            </label>
          </div>
        </div>
        <p role="status" className="sr-only">{isSettled ? `${number(found)} properties` : ""}</p>
        {loaded.state === "failed" && <div className="mb-3"><Failure message={loaded.message} onRetry={retry} /></div>}
        {!hasFailed && (rows.length === 0 ? (
          <div className={`${cardStyle} py-10! text-center`}>
            <h3 className="text-xl font-bold">No property matches</h3><p className="text-soft">Check the spelling, or clear the search and filters.</p>
            <button type="button" className={`mt-4 ${buttonStyle}`} onClick={() => change({ text: "", kind: null, level: null })}>Show all properties</button>
          </div>
        ) : (
          <ul
            key={listKey} aria-label="Properties" aria-busy={!isSettled} className={`${cardStyle} ${listKey === keyAtReturn ? "" : "list-arrives"} divide-y divide-line overflow-hidden p-0!`}
          >
            {rows.map((row, i) => <li key={row.id} style={{ animationDelay: `${i * 28}ms` }}><Row row={row} kind={shownKind} onOpen={onOpen} /></li>)}
          </ul>
        ))}
        {!hasFailed && found > pageSize && (
          <nav aria-label="Pages of the list" className="my-5 flex flex-wrap items-center justify-center gap-3.5">
            <button type="button" disabled={page.page === 0} className={`${buttonStyle} disabled:opacity-45`} onClick={() => { change({ page: page.page - 1 }, true); results.current?.focus({ preventScroll: true }); }}><Icon name="back" className="size-5" />Previous</button>
            <span>{number(page.page * pageSize + 1)} to {number(page.page * pageSize + rows.length)} of {number(found)}</span>
            <button type="button" disabled={(page.page + 1) * pageSize >= found} className={`${buttonStyle} disabled:opacity-45`} onClick={() => { change({ page: page.page + 1 }, true); results.current?.focus({ preventScroll: true }); }}>Next<Icon name="next" className="size-5" /></button>
          </nav>
        )}
      </div>
    </>
  );
}

/** The problem the list is filtered by comes first. */
export const mainProblem = (row: PropertyRow, kind: ListFilter["kind"]) => row.problems.find((p) => kind !== null && p.kind === kind) ?? row.problems[0];

interface LinkProps { row: PropertyRow; kind: ListFilter["kind"]; onOpen: OpenProperty; id?: string; className: string; children: ReactNode }

function PropertyLink({ row, kind, onOpen, id, className, children }: LinkProps) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    // A new tab or window is the browser's business.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpen(row, kind, event.currentTarget.querySelector("svg"));
  };
  return <a id={id} href={placeLink({ parcelId: row.id, topic: mainProblem(row, kind)?.topic ?? "build", answer: null })} onClick={open} className={className}>{children}</a>;
}

function Row({ row, kind, onOpen }: { row: PropertyRow; kind: ListFilter["kind"]; onOpen: OpenProperty }) {
  const main = mainProblem(row, kind);
  const others = row.problems.filter((p) => p !== main);
  const { icon, tone } = lookOfProblem(main);
  return (
    <PropertyLink
      row={row} kind={kind} onOpen={onOpen} id={rowId(row.id)}
      className="property-row grid grid-cols-[72px_minmax(0,1fr)_24px] items-center gap-x-3.5 gap-y-1 px-4 py-3 leading-snug hover:bg-[#f3f5ff] focus-visible:outline-offset-[-4px] lg:grid-cols-[84px_minmax(0,1.15fr)_minmax(0,1.5fr)_112px_24px] lg:gap-x-[18px] lg:px-[22px]"
    >
      <span className="row-span-2 flex h-[66px] items-end justify-center overflow-hidden rounded-[14px] border-b-4 border-kerb bg-linear-to-b from-[#d6eaff] to-[#eef7ff] lg:row-span-1"><BuildingArt use={row.use} className="h-[54px] w-[66px]" /></span>
      <span className="min-w-0"><strong className="block text-lg leading-tight">{row.address}</strong><span className="block text-[15px] text-soft first-letter:uppercase">{row.use} · {row.owner ?? "No owner on record"}</span></span>
      <span className="col-start-2 flex min-w-0 items-center gap-2.5 lg:col-start-auto">
        <span className={`hidden sm:block [&>span]:size-[34px] [&>span]:rounded-[11px]`}><ToneIcon icon={icon} tone={tone} /></span>
        <span><strong className="block">{main?.text ?? "Nothing serious found"}</strong>{others.length > 0 && <span className="text-[15px] text-soft">Also: {others.map((p) => lower(p.text)).join(", ")}</span>}</span>
      </span>
      <span className={`hidden justify-self-end rounded-full px-3 py-1 text-[15px] font-semibold whitespace-nowrap lg:block ${row.problems.length > 0 ? "bg-plain-soft" : "bg-good-soft text-good"}`}>{row.problems.length === 0 ? "No problems" : `${row.problems.length} ${row.problems.length === 1 ? "problem" : "problems"}`}</span>
      <Icon name="next" className="property-arrow col-start-3 row-span-2 row-start-1 size-6 text-brand-text lg:col-start-auto lg:row-span-1 lg:row-start-auto" />
    </PropertyLink>
  );
}

/** The first screen in outline while the server starts, which can take a few seconds after a quiet spell. */
function ListLoading() {
  const block = "rounded-3xl bg-white/70 motion-safe:animate-pulse";
  return (
    <>
      <div className="bg-linear-to-b from-[#cfe6ff] to-[#eaf5ff] to-75%">
        <div className={`${pageWidth} pt-7 pb-10 text-center sm:pt-9`}>
          <h1 className="text-[34px] leading-none font-extrabold tracking-tight text-balance sm:text-5xl lg:text-[56px]">Know the risks before you buy</h1>
          <p role="status" className="mx-auto mt-3 text-[17px] text-balance text-[#3b3b63] sm:text-[19px]">Loading the properties and their records…</p>
          <div aria-hidden="true" className={`mx-auto mt-5 h-[58px] max-w-[680px] rounded-full! ${block}`} />
          <div aria-hidden="true" className="mt-10 h-[150px]" />
        </div>
        <Road traffic={2} />
      </div>
      <div aria-hidden="true" className={pageWidth}>
        <div className={`mt-[18px] h-28 ${block}`} />
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">{Array.from({ length: 6 }, (_, i) => <div key={i} className={`h-28 ${block}`} />)}</div>
      </div>
    </>
  );
}
