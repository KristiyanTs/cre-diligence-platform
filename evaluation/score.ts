import { squash } from "../src/core/text.ts";
import { z } from "zod";
import type { AnswerStatus, QueryResponse, Route } from "../src/server/contract.ts";
import { quoteIsIn } from "../src/synthesis/checks.ts";

// Scores that code can decide. Whether the meaning is right is for evaluation/judge.ts and people.

const answerKeySchema = z.object({
  asOf: z.iso.date(),
  questions: z.array(z.object({
    id: z.string(),
    split: z.enum(["dev", "holdout"]),
    category: z.string(),
    route: z.enum(["graph", "text", "both", "none"]),
    outcome: z.enum(["answered", "conflict", "insufficient_evidence", "not_found", "needs_clarification"]),
    question: z.string(),
    expectedFacts: z.array(z.string()),
    records: z.array(z.string()),
    passages: z.array(z.object({ docId: z.string(), page: z.number(), quote: z.string() })),
    mustNot: z.array(z.string()),
  })),
});
export type AnswerKey = z.infer<typeof answerKeySchema>;
export type Question = AnswerKey["questions"][number];
export const parseAnswerKey = (json: string): AnswerKey => answerKeySchema.parse(JSON.parse(json));

/** Found out of expected, or correct out of checked. */
export interface Count { hit: number; total: number }

/** "failed": the model or the pipeline failed, which is neither an answer nor a decision to abstain. */
export type Abstention = "correct" | "wrongly_answered" | "wrongly_refused" | "failed";

export interface QuestionScore {
  id: string;
  category: string;
  status: { expected: AnswerStatus; actual: AnswerStatus | "pipeline_error"; correct: boolean };
  route: { expected: Route; actual: Route | null; correct: boolean };
  records: Count;
  passages: Count;
  citations: Count;
  /** How much was retrieved, found or not expected. Null when the pipeline threw. */
  returned: { facts: number; passages: number } | null;
  abstention: Abstention;
  missingRecords: string[];
  removedClaims: number;
  error: string | null;
}

/** What one question produced. `response` is null when the pipeline itself threw. */
export interface Outcome { question: Question; response: QueryResponse | null; error: string | null }

const answers = (status: AnswerStatus) => status === "answered" || status === "conflict";

function abstention(expected: AnswerStatus, actual: AnswerStatus | undefined): Abstention {
  if (actual === undefined || actual === "model_error") return "failed";
  if (answers(expected) === answers(actual)) return "correct";
  return answers(actual) ? "wrongly_answered" : "wrongly_refused";
}

/** Checked again here, so a bug in the app's own check shows up as a low count. */
function validCitations({ claims, pack }: QueryResponse): Count {
  const valid = claims.flatMap((claim) => claim.citations).map(({ id, quote }) => {
    if (pack.facts.some((fact) => fact.id === id)) return true;
    const passage = pack.passages.find((p) => p.id === id);
    return passage !== undefined && quote !== null && quoteIsIn(quote, passage.text);
  });
  const uncited = claims.filter((claim) => claim.citations.length === 0).length;
  return { hit: valid.filter(Boolean).length, total: valid.length + uncited };
}

export function scoreQuestion({ question, response, error }: Outcome): QuestionScore {
  const retrieved = new Set(response?.pack.facts.flatMap((fact) => fact.sources)
    .map((source) => (source.kind === "registry" ? source.recordId : "")));
  const missingRecords = question.records.filter((id) => !retrieved.has(id));
  const foundPassages = question.passages.filter((expected) => response?.pack.passages.some((p) =>
    p.docId === expected.docId && p.page === expected.page && squash(p.text).includes(squash(expected.quote))));
  return {
    id: question.id, category: question.category,
    status: { expected: question.outcome, actual: response?.status ?? "pipeline_error", correct: response?.status === question.outcome },
    route: { expected: question.route, actual: response?.pack.route ?? null, correct: response?.pack.route === question.route },
    records: { hit: question.records.length - missingRecords.length, total: question.records.length },
    passages: { hit: foundPassages.length, total: question.passages.length },
    citations: response ? validCitations(response) : { hit: 0, total: 0 },
    returned: response && { facts: response.pack.facts.length, passages: response.pack.passages.length },
    abstention: abstention(question.outcome, response?.status),
    missingRecords, removedClaims: response?.removedClaims.length ?? 0, error: error ?? response?.error?.message ?? null,
  };
}

export interface CategorySummary {
  questions: number;
  status: Count; route: Count; records: Count; passages: Count; citations: Count;
  /** Averages. Returning everything would give full recall, so read records and passages next to these. */
  factsPerQuestion: number; passagesPerQuestion: number;
  wronglyAnswered: number; wronglyRefused: number; failed: number;
}

const add = (counts: Count[]): Count =>
  ({ hit: counts.reduce((sum, c) => sum + c.hit, 0), total: counts.reduce((sum, c) => sum + c.total, 0) });
const tally = (checks: boolean[]): Count => ({ hit: checks.filter(Boolean).length, total: checks.length });

/** To one decimal. Zero for no values. */
const average = (values: number[]) => Math.round(values.reduce((sum, v) => sum + v, 0) / Math.max(values.length, 1) * 10) / 10;

/** Raw counts per category, plus "all". With this few questions a percentage would mislead. */
export function summarize(scores: QuestionScore[]): Record<string, CategorySummary> {
  const groups: [string, QuestionScore[]][] = [...new Set(scores.map((s) => s.category))].sort()
    .map((category) => [category, scores.filter((s) => s.category === category)]);
  return Object.fromEntries([...groups, ["all", scores] as [string, QuestionScore[]]].map(([name, group]) => [name, {
    questions: group.length,
    status: tally(group.map((s) => s.status.correct)), route: tally(group.map((s) => s.route.correct)),
    records: add(group.map((s) => s.records)), passages: add(group.map((s) => s.passages)), citations: add(group.map((s) => s.citations)),
    factsPerQuestion: average(group.flatMap((s) => s.returned?.facts ?? [])),
    passagesPerQuestion: average(group.flatMap((s) => s.returned?.passages ?? [])),
    wronglyAnswered: group.filter((s) => s.abstention === "wrongly_answered").length,
    wronglyRefused: group.filter((s) => s.abstention === "wrongly_refused").length,
    failed: group.filter((s) => s.abstention === "failed").length,
  }]));
}
