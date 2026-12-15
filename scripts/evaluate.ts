import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { agreement, judge, labelSheet, readLabels, type Judgment } from "../evaluation/judge.ts";
import { createPipeline } from "../evaluation/pipeline.ts";
import { runEvaluation, type ResultFile } from "../evaluation/run.ts";
import { parseAnswerKey } from "../evaluation/score.ts";
import { createAnthropicModel, modelName } from "../src/llm/anthropic-model.ts";
import { readRecordings, RecordedModel } from "../src/llm/recorded-model.ts";
import { CLAIM_JUDGE_PROMPT_ID } from "../src/synthesis/judge.ts";
import { PROMPT_ID } from "../src/synthesis/prompt.ts";

const usage = `node scripts/evaluate.ts --model live|recorded|none [--holdout] [--judge]
node scripts/evaluate.ts --agreement evaluation/results/<run>.json`;

const { values } = parseArgs({
  options: {
    model: { type: "string" }, holdout: { type: "boolean", default: false },
    judge: { type: "boolean", default: false }, agreement: { type: "string" },
  },
});
const root = join(import.meta.dirname, "..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();

function reportAgreement(path: string): void {
  const result = JSON.parse(readFileSync(path, "utf8")) as ResultFile;
  if (result.judgments.length === 0) throw new Error("This run has no judge verdicts. Run it with --judge.");
  const { labeled, agree, pairs } = agreement(result.judgments, readLabels(readFileSync(path.replace(/\.json$/, "-labels.csv"), "utf8")));
  console.log(`${labeled} of ${result.items.length} items labeled by hand. Judge agrees on ${agree} of ${labeled}.`);
  console.table(pairs);
}

async function evaluate(choice: string): Promise<void> {
  const models = {
    live: () => createAnthropicModel(), none: () => null,
    recorded: () => new RecordedModel(readRecordings(join(root, "evaluation", "recordings.json")), modelName()),
  };
  if (!Object.hasOwn(models, choice)) throw new Error(usage);
  const model = models[choice as keyof typeof models]();
  const key = parseAnswerKey(readFileSync(join(root, "data", "answer-key.json"), "utf8"));
  const run = await runEvaluation(key, values.holdout ? "holdout" : "dev", await createPipeline(model));

  const judgeModel = values.judge ? createAnthropicModel() : null;
  const judgments: Judgment[] = judgeModel ? await judge(run.items, judgeModel) : [];
  const date = new Date().toISOString();
  const result: ResultFile = {
    date, commit: git("rev-parse", "HEAD") + (git("status", "--porcelain") ? " with uncommitted changes" : ""),
    promptVersion: `${PROMPT_ID}, ${CLAIM_JUDGE_PROMPT_ID}`, requestedModel: model?.model ?? "none", judgeModel: judgeModel?.model ?? null, ...run, judgments,
  };
  const path = join(root, "evaluation", "results", `${date.replaceAll(":", "-").slice(0, 19)}-${run.split}-${choice}`);
  writeFileSync(`${path}.json`, `${JSON.stringify(result, null, 2)}\n`);
  writeFileSync(`${path}-labels.csv`, labelSheet(run.items));

  console.table(Object.fromEntries(Object.entries(run.summary).map(([category, summary]) => [category,
    Object.fromEntries(Object.entries(summary).map(([name, v]) => [name, typeof v === "number" ? v : `${v.hit}/${v.total}`]))])));
  console.log(`Answered by: ${run.modes.join(", ") || "nothing"}\nWritten to ${path}.json`);
}

if (values.agreement) reportAgreement(values.agreement);
else await evaluate(values.model ?? "");
