"use client";
import { useEffect, useState, type RefObject } from "react";
import type { PropertySummary, QueryResponse } from "../server/contract.ts";
import { answerAsText, answerHeadline, answerAboutUse, type Headline } from "./answer-headline.ts";
import { AnswerView } from "./answer-view.tsx";
import type { AskedQuestion } from "./api-client.ts";
import { arrangeAnswer } from "./arrange-answer.ts";
import type { CitationProps } from "./citation-button.tsx";
import { Icon } from "./icons.tsx";
import type { OpenRisk } from "./risk-list.tsx";
import { Failure, buttonStyle, cardStyle, strongToneStyle, toneStyle } from "./ui.tsx";
import { formatLongDate } from "./wording.ts";

export type Answer =
  | { state: "loading"; asked: AskedQuestion }
  | { state: "cancelled"; asked: AskedQuestion }
  | { state: "failed"; asked: AskedQuestion; message: string }
  | { state: "ready"; asked: AskedQuestion; response: QueryResponse };

interface Props {
  answer: Answer;
  /** The property the answer is about. */
  property: PropertySummary;
  heading: RefObject<HTMLHeadingElement | null>;
  usesModel: boolean;
  onBack: () => void;
  onOpen: CitationProps["onOpen"];
  onOpenRisk: OpenRisk;
  onTerm: (term: string) => void;
  onRetry: (asked: AskedQuestion) => void;
  onCancel: () => void;
  /** The short wording of an example question, shown in place of the full text it sends. */
  shownAs?: string;
}

export function AnswerPage(props: Props) {
  const { answer, property, heading, usesModel, onBack, onRetry, onCancel, shownAs } = props;
  const { question } = answer.asked;
  const shown = shownAs ?? question;
  const response = answer.state === "ready" ? answer.response : null;
  const use = response && answerAboutUse(response, property);
  const headline = response && answerHeadline(response, use);
  return (
    <section aria-label="Answer" aria-busy={answer.state === "loading"}>
      <div className="flex flex-wrap items-center justify-between gap-2 py-4">
        <button type="button" className={buttonStyle} onClick={onBack}><Icon name="back" className="size-5" />Back to {property.parcel.address}</button>
        {response && headline && <CopyButton text={answerAsText(question, headline, response)} />}
      </div>
      {response && headline ? (
        <>
          <Banner question={shown} askedAbout={response.askedAbout?.id === property.parcel.id ? property.parcel.address : response.askedAbout?.label} asOf={response.pack.asOf} headline={headline} heading={heading} />
          <AnswerView {...props} response={response} arranged={arrangeAnswer(response)} use={use} advice={headline.advice} onRetry={() => onRetry(answer.asked)} />
        </>
      ) : (
        <div className={cardStyle}>
          <h1 ref={heading} tabIndex={-1} className="text-2xl leading-tight font-extrabold tracking-tight wrap-anywhere">{shown}</h1>
          <div className="mt-3">
            {answer.state === "loading" && <Waiting usesModel={usesModel} onCancel={onCancel} />}
            {answer.state === "cancelled" && (
              <><p>This question was stopped.</p><button type="button" className={`mt-3 ${buttonStyle}`} onClick={() => onRetry(answer.asked)}>Ask again</button></>
            )}
            {answer.state === "failed" && <Failure message={answer.message} onRetry={() => onRetry(answer.asked)} />}
          </div>
        </div>
      )}
    </section>
  );
}

interface BannerProps { question: string; askedAbout: string | undefined; asOf: string; headline: Headline; heading: Props["heading"] }

function Banner({ question, askedAbout, asOf, headline, heading }: BannerProps) {
  const { tone, icon, title, text, fromAi } = headline;
  const size = title.length > 60 ? "text-2xl sm:text-3xl leading-tight" : "text-4xl sm:text-5xl leading-none";
  return (
    <div className={`grid items-center gap-4 rounded-[28px] p-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-6 sm:p-8 ${toneStyle[tone]}`}>
      <span className={`grid size-16 place-items-center rounded-full text-white sm:size-[92px] ${strongToneStyle[tone]}`}><Icon name={icon} className="size-9 sm:size-12" /></span>
      <div>
        <p className="wrap-anywhere">{question}<span className="block text-[15px]">{askedAbout && `Asked about ${askedAbout}. `}As of {formatLongDate(asOf)}</span></p>
        <h1 ref={heading} tabIndex={-1} className={`my-2 font-extrabold tracking-tight text-balance text-ink wrap-anywhere ${size}`}>{title}</h1>
        <p className="max-w-[38em] text-lg leading-snug wrap-anywhere">{text}</p>
        {fromAi && <p className="mt-2 text-[15px]">The answer above was written by AI, then checked against its sources.</p>}
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [result, setResult] = useState<"copied" | "blocked" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 4000);
    return () => clearTimeout(timer);
  }, [result]);
  // The clipboard does not exist on a page opened without a secure connection.
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("blocked");
    }
  };
  return (
    <button type="button" className={buttonStyle} onClick={() => void copy()}>
      <Icon name={result === "copied" ? "check" : "copy"} className="size-5" />
      <span aria-live="polite">{result === "copied" ? "Copied with its sources" : result === "blocked" ? "The browser blocked copying" : "Copy answer"}</span>
    </button>
  );
}

const slowAfterSeconds = 5;

function Waiting({ usesModel, onCancel }: { usesModel: boolean; onCancel: () => void }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 500);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <p>{usesModel ? "The AI is writing an answer from the records and documents. Each statement is checked before it is shown." : "Searching the records and documents…"}</p>
      {/* Read out once. The seconds would be read out every time they change. */}
      <p role="status" className="mt-1 text-soft">
        {seconds >= slowAfterSeconds && (usesModel ? "Still working. Writing and checking can take up to two and a half minutes." : "Still working. The first question after a start can take longer.")}
      </p>
      <p className="mt-1 text-soft tabular-nums">{seconds} {seconds === 1 ? "second" : "seconds"} so far</p>
      <button type="button" className={`mt-3 ${buttonStyle}`} onClick={onCancel}>Cancel</button>
    </>
  );
}
