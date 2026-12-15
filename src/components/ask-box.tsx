"use client";
import { useState, type FormEvent } from "react";
import { maxQuestionLength } from "./limits.ts";
import { buttonStyle, cardStyle, primaryStyle } from "./ui.tsx";
import { formatDate } from "./wording.ts";

/** A question with an answer saved in the project. `question` is sent exactly as written, or the saved answer is not found. */
export interface ExampleQuestion { question: string; label: string }

interface Props {
  address: string;
  examples: ExampleQuestion[];
  /** The date of the records. Empty until it is known. Later dates cannot be asked about. */
  recordsDate: string;
  onAsk: (question: string, asOf: string) => void;
}

export function AskBox({ address, examples, recordsDate, onAsk }: Props) {
  const [question, setQuestion] = useState("");
  /** Null until the reader picks a date. Then the server's own date applies. */
  const [asOf, setAsOf] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [dateProblem, setDateProblem] = useState<string | null>(null);

  function ask(text: string) {
    const length = text.trim().length;
    const found = length === 0 ? "Type a question first."
      : length > maxQuestionLength ? `Keep the question to ${maxQuestionLength} characters or fewer. It has ${length}.` : null;
    const isLate = asOf !== null && recordsDate !== "" && asOf > recordsDate;
    setProblem(found);
    setDateProblem(isLate ? `The records end on ${formatDate(recordsDate)}. Choose that date or an earlier one.` : null);
    if (!found && !isLate) onAsk(text.trim(), asOf ?? "");
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    ask(question);
  }

  return (
    <section aria-label="Ask a question" className={`${cardStyle} mt-5`}>
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="question" className="text-lg font-bold">Ask something else about {address}</label>
        <div className="mt-2 flex items-center gap-2 rounded-full border-2 border-edge bg-white p-1 pl-5 focus-within:border-brand">
          <input
            id="question" value={question} autoComplete="off" onChange={(e) => setQuestion(e.target.value)} aria-invalid={problem !== null} aria-describedby="question-help"
            placeholder="Who owns it?" className="min-h-12 min-w-0 flex-1 bg-transparent outline-none placeholder:text-soft"
          />
          <button type="submit" className={primaryStyle}>Ask</button>
        </div>
        <p id="question-help" role={problem ? "alert" : undefined} className={`mt-2 text-[15px] ${problem ? "font-semibold text-bad" : "text-soft"}`}>
          {problem ?? "We'll answer about this property. To ask about another one, use its address."}
        </p>
        {examples.length > 0 && (
          <ul aria-label="Example questions" className="mt-3 flex flex-wrap gap-2">
            {examples.map((example) => <li key={example.question}><button type="button" className={buttonStyle} onClick={() => ask(example.question)}>{example.label}</button></li>)}
          </ul>
        )}
        <details className="mt-3">
          <summary className="py-2 font-semibold text-brand-text">Ask about an earlier date</summary>
          <label htmlFor="as-of" className="mt-1 mb-1 block">Answer as of this date</label>
          <input
            id="as-of" type="date" value={asOf ?? recordsDate} max={recordsDate || undefined} onChange={(e) => setAsOf(e.target.value)}
            aria-invalid={dateProblem !== null} aria-describedby={dateProblem ? "as-of-help" : undefined} className="min-h-11 rounded-xl border-2 border-edge px-3"
          />
        </details>
        {dateProblem && <p id="as-of-help" role="alert" className="mt-1 font-semibold text-bad">{dateProblem}</p>}
      </form>
    </section>
  );
}
