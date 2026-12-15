import type { AnswerMode } from "../src/server/contract.ts";
import { itemsFor, type Item, type Judgment } from "./judge.ts";
import type { Pipeline } from "./pipeline.ts";
import { scoreQuestion, summarize, type AnswerKey, type CategorySummary, type Outcome, type QuestionScore } from "./score.ts";

export type Split = "dev" | "holdout";

export interface Run {
  split: Split;
  outcomes: Outcome[];
  scores: QuestionScore[];
  summary: Record<string, CategorySummary>;
  items: Item[];
  /** Models and modes that answered, as the responses report them. */
  modes: string[];
}

/** What scripts/evaluate.ts writes to evaluation/results/. */
export interface ResultFile extends Run {
  date: string;
  commit: string;
  promptVersion: string;
  requestedModel: string;
  judgments: Judgment[];
  judgeModel: string | null;
}

const modeName = (mode: AnswerMode) => (mode.kind === "no_model" ? "no_model" : `${mode.kind} ${mode.model}`);

export async function runEvaluation(key: AnswerKey, split: Split, pipeline: Pipeline): Promise<Run> {
  const outcomes: Outcome[] = [];
  for (const question of key.questions.filter((q) => q.split === split)) {
    try {
      outcomes.push({ question, response: await pipeline(question.question, key.asOf), error: null });
    } catch (error) {
      // The question stays in the totals as a failure.
      outcomes.push({ question, response: null, error: error instanceof Error ? error.message : String(error) });
    }
  }
  const scores = outcomes.map(scoreQuestion);
  const modes = outcomes.flatMap((o) => (o.response?.mode ? [modeName(o.response.mode)] : []));
  return { split, outcomes, scores, summary: summarize(scores), items: outcomes.flatMap(itemsFor), modes: [...new Set(modes)].sort() };
}
