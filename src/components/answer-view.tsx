import type { ReactNode } from "react";
import type { AnswerMode, Claim, Conflict, Passage, QueryResponse } from "../server/contract.ts";
import { isDrawnAsTiles, type UseAnswer } from "./answer-headline.ts";
import type { ArrangedAnswer } from "./arrange-answer.ts";
import { CitationButton, citationLabels, type CitationProps } from "./citation-button.tsx";
import { ExplainedText, termsIn } from "./explained-text.tsx";
import { FactGroups } from "./fact-groups.tsx";
import { Icon } from "./icons.tsx";
import { namesOfUses } from "./property-wording.ts";
import { RiskList, type OpenRisk } from "./risk-list.tsx";
import { Advice, Card, Notice, TextList, buttonStyle } from "./ui.tsx";
import { UseTimeline, WhoSaysWhat } from "./use-detail.tsx";
import { formatDate, isPartial, matchText, modeText, passagePlace, plainDates, routeText, statusLabel } from "./wording.ts";

/** Without a model the summary says so, and a badge would repeat it. */
function ModeBadge({ mode }: { mode: AnswerMode | null }) {
  if (!mode || mode.kind === "no_model") return null;
  const { badge, meaning } = modeText[mode.kind];
  return (
    <p className="mb-3 text-[15px] text-soft">
      <span className="mr-2 inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1 text-sm font-semibold text-brand-text">
        <Icon name="spark" className="size-4" />{badge}{mode.kind === "recorded" && ` ${formatDate(mode.recordedAt)}`}
      </span>
      {meaning} Model: {mode.model}.
    </p>
  );
}

/** Asking again cannot help when nobody saved an answer, the model declined, or the key is wrong. */
const worthRetrying = (response: QueryResponse) => !["not_recorded", "refusal", "auth"].includes(response.error?.reason ?? "not_recorded");

function Failed({ response, onRetry }: { response: QueryResponse; onRetry: () => void }) {
  const retry = worthRetrying(response) && <button type="button" className={`mt-3 ${buttonStyle}`} onClick={onRetry}>Try again</button>;
  if (isPartial(response)) {
    return (
      <div className="mt-5">
        <Notice tone="warning" title="The AI's correction step failed">
          <p>{response.error?.message}</p>
          <p>Only the statements that passed the checks are shown, so the answer may leave something out.</p>
          {retry}
        </Notice>
      </div>
    );
  }
  if (response.status !== "model_error") return null;
  return (
    <div className="mt-5">
      <Notice tone="error" title="The AI could not answer">
        <p>{response.error?.message}</p>
        <p>What was found for this question is listed below as it stands in the sources.</p>
        {retry}
      </Notice>
    </div>
  );
}

/** The buttons for the sources of one statement. */
type Cite = (sources: { id: string; quote: string | null }[]) => ReactNode;
const toSources = (ids: string[]) => ids.map((id) => ({ id, quote: null }));

const Claims = ({ claims, cite, onTerm }: { claims: Claim[]; cite: Cite; onTerm: (term: string) => void }) => (
  <ul className="space-y-4">
    {claims.map((claim, i) => (
      <li key={i} className="max-w-[68ch] wrap-anywhere">
        <ExplainedText text={claim.text} known={claims.slice(0, i).flatMap((c) => termsIn(c.text))} onTerm={onTerm} />
        <div className="mt-1">
          {claim.citations.length === 0 && <span className="font-semibold text-bad">[no source given]</span>}
          {cite(claim.citations)}
        </div>
      </li>
    ))}
  </ul>
);

const Difference = ({ conflict, cite }: { conflict: Conflict; cite: Cite }) => (
  <div>
    <h3 className="font-bold">{conflict.topic}</h3>
    <p className="mb-2 text-soft">{conflict.unresolved ? "Open: the sources disagree." : "Settled by the registry."}</p>
    <ul className="grid gap-3 sm:grid-cols-2">
      {conflict.positions.map((position, i) => (
        <li key={i} className="rounded-2xl bg-paper p-4 text-base wrap-anywhere">
          {plainDates(position.text)} <div className="mt-2">{cite(toSources(position.citationIds))}</div>
        </li>
      ))}
    </ul>
  </div>
);

const Passages = ({ passages, cite }: { passages: Passage[]; cite: Cite }) => (
  <ul className="space-y-4">
    {passages.map((passage) => (
      <li key={passage.id}>
        {cite(toSources([passage.id]))}
        <p className="mt-1 text-base whitespace-pre-line wrap-anywhere">{passage.text}</p>
        {passage.matchedBy.length > 0 && <p className="text-[15px] text-soft">Found by {passage.matchedBy.map((m) => matchText[m]).join(" and ")}.</p>}
      </li>
    ))}
  </ul>
);

/** How many passages to show at once when no AI statement points the reader to the right one. */
const openPassages = 3;

interface Props extends Pick<CitationProps, "onOpen"> {
  response: QueryResponse;
  arranged: ArrangedAnswer;
  use: UseAnswer | null;
  advice: string | null;
  onOpenRisk: OpenRisk;
  onTerm: (term: string) => void;
  onRetry: () => void;
}

export function AnswerView({ response, arranged, use, advice, onOpen, onOpenRisk, onTerm, onRetry }: Props) {
  const { pack, graph, removedClaims, alsoOnRecord } = response;
  const { mainClaims, otherClaims, keyGroups, suspicious, otherGroups, passages, numbers } = arranged;
  const cite: Cite = (sources) => {
    const labels = citationLabels(sources.map((s) => s.id), response);
    return sources.map(({ id, quote }, i) => <CitationButton key={i} id={id} label={labels[i]!} quote={quote} numbers={numbers} response={response} onOpen={onOpen} />);
  };
  const missing = [...new Set([...response.missing, ...pack.missing])];

  const readsEvidence = response.claims.length === 0;
  const inView = readsEvidence ? passages.slice(0, openPassages) : [];
  const closedPassages = passages.slice(inView.length);
  const closedGroups = readsEvidence ? [] : otherGroups;
  const closedCount = closedPassages.length + closedGroups.reduce((sum, { facts }) => sum + facts.length, 0);
  const tiles = use && pack.conflicts.some((conflict) => isDrawnAsTiles(conflict, use)) ? use : null;
  const changed = use && new Set(use.finding.periods.map((p) => p.permission)).size > 1 ? use : null;
  return (
    <>
      <Failed response={response} onRetry={onRetry} />
      {advice && <Advice text={advice} />}
      {changed && <Card title="What changed"><p className="text-soft">{namesOfUses[changed.finding.use].name} under the city&apos;s zoning register</p><UseTimeline finding={changed.finding} /></Card>}

      {pack.conflicts.length > 0 && (
        <Card title={tiles ? "Who says what" : "Where the sources differ"}>
          {tiles && <><p className="text-soft">{namesOfUses[tiles.finding.use].name} at {tiles.property.parcel.address}</p><WhoSaysWhat {...tiles} /></>}
          <div className={`space-y-5 ${tiles ? "mt-6" : ""}`}>{pack.conflicts.map((conflict, i) => <Difference key={i} conflict={conflict} cite={cite} />)}</div>
        </Card>
      )}

      {mainClaims.length > 0 && (
        <Card title="Main findings by the AI">
          <ModeBadge mode={response.mode} />
          {use && response.summary && <p className="mb-3 text-[15px] text-soft">{response.summary}</p>}
          <Claims claims={mainClaims} cite={cite} onTerm={onTerm} />
          <p className="mt-4 text-[15px] text-soft">Choose an underlined word to see what it means.</p>
        </Card>
      )}
      {mainClaims.length === 0 && otherClaims.length > 0 && (
        <Card title="Findings by the AI"><ModeBadge mode={response.mode} /><Claims claims={otherClaims} cite={cite} onTerm={onTerm} /></Card>
      )}

      {keyGroups.length > 0 && (
        <Card title="What the records say">
          <FactGroups groups={keyGroups} graph={graph} cite={(id) => cite(toSources([id]))} />
          {arranged.keyFactsInConflicts && <p className="mt-3 text-[15px] text-soft">Records quoted under {tiles ? "Who says what" : "Where the sources differ"} are not repeated here.</p>}
        </Card>
      )}
      {readsEvidence && otherGroups.length > 0 && (
        <Card title={keyGroups.length > 0 ? "Other records" : "What the records say"}><FactGroups groups={otherGroups} graph={graph} cite={(id) => cite(toSources([id]))} /></Card>
      )}
      {inView.length > 0 && <Card title="Closest passages in the documents"><Passages passages={inView} cite={cite} /></Card>}

      {missing.length + pack.warnings.length + suspicious.length > 0 && (
        <div className="mt-5 space-y-3">
          {missing.length > 0 && <Notice tone="warning" title="Missing evidence"><TextList items={missing} /></Notice>}
          {pack.warnings.length > 0 && <Notice tone="warning" title="Warnings"><TextList items={pack.warnings} /></Notice>}
          {suspicious.length > 0 && (
            <Notice tone="warning" title="Text aimed at an AI">
              <p className="mb-2">These passages contain text that reads like an instruction to an AI. Do not treat it as a finding.</p>
              <ul className="space-y-3">
                {suspicious.map((passage) => (
                  <li key={passage.id}>{passagePlace(passage)} {cite(toSources([passage.id]))}<blockquote className="mt-1 border-l-2 border-warn pl-3 whitespace-pre-line">{passage.text}</blockquote></li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      )}

      {alsoOnRecord.map((also) => (
        <Card key={also.parcel.id} title={`Also check before you buy ${also.parcel.address}`}>
          <p className="text-soft">The answer above does not cover these. They come straight from today&apos;s records, whatever date you asked about.</p>
          <RiskList {...also} onOpen={onOpenRisk} />
        </Card>
      ))}

      <details className="mt-5 rounded-3xl bg-white px-5 py-3 sm:px-6">
        <summary className="py-2 text-lg font-bold text-brand-text">More details{removedClaims.length > 0 && `, with ${removedClaims.length} withheld AI ${removedClaims.length === 1 ? "statement" : "statements"}`}</summary>
        <div className="space-y-6 pt-3 pb-3">
          {mainClaims.length > 0 && otherClaims.length > 0 && <div><h3 className="mb-2 font-bold">Other findings by the AI</h3><Claims claims={otherClaims} cite={cite} onTerm={onTerm} /></div>}
          {removedClaims.length > 0 && (
            <Notice tone="info" title="Withheld AI statements">
              <p className="mb-2">These failed a check against the sources. Do not rely on them.</p>
              <ul className="space-y-2">
                {removedClaims.map((claim, i) => <li key={i}><q>{claim.text}</q><br /><span className="font-semibold">Reason:</span> {claim.reason}</li>)}
              </ul>
            </Notice>
          )}
          {closedCount > 0 && (
            <details>
              <summary className="py-2 font-semibold text-brand-text">{readsEvidence ? "More passages found" : "Other records and passages found"} ({closedCount})</summary>
              <div className="mt-3 space-y-5">
                {closedGroups.length > 0 && <FactGroups groups={closedGroups} graph={graph} cite={(id) => cite(toSources([id]))} />}
                {closedPassages.length > 0 && <Passages passages={closedPassages} cite={cite} />}
              </div>
            </details>
          )}
          <div className="text-[15px] text-soft">
            <p><strong>Result:</strong> {statusLabel(response)}, as of {formatDate(pack.asOf)}</p>
            <p><strong>Searched:</strong> {routeText[pack.route]}. {plainDates(pack.routeReason)}</p>
            {pack.entities.length > 0 && <p><strong>Matched in your question:</strong> {pack.entities.map((e) => `${e.label} (${e.id})`).join(", ")}</p>}
          </div>
        </div>
      </details>
    </>
  );
}
