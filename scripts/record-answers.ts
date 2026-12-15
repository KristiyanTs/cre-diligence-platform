import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createPipeline } from "../evaluation/pipeline.ts";
import { parseAnswerKey } from "../evaluation/score.ts";
import { limitSpending } from "../evaluation/spending-limit.ts";
import { createAnthropicModel } from "../src/llm/anthropic-model.ts";
import type { LanguageModel } from "../src/llm/language-model.ts";
import { readRecordings, RecordedModel, RecordingModel, writeRecordings } from "../src/llm/recorded-model.ts";

// Asks a live model and saves its real replies for offline use: the written claims and the verdicts on them. Needs credentials and costs money.
// Usage: node scripts/record-answers.ts --max-usd 3 ["a question" ...]   Without questions: every dev question.
// A reply that is already saved is used again and not paid for twice.

const { values, positionals } = parseArgs({ options: { "max-usd": { type: "string" } }, allowPositionals: true });
const maxUsd = Number(values["max-usd"]);
if (!(maxUsd > 0)) throw new Error("Say how much this may cost, for example: npm run record -- --max-usd 3");

const root = join(import.meta.dirname, "..");
const path = join(root, "evaluation", "recordings.json");
const key = parseAnswerKey(readFileSync(join(root, "data", "answer-key.json"), "utf8"));
const questions = positionals.length > 0 ? positionals : key.questions.filter((q) => q.split === "dev").map((q) => q.question);

const { fetch, spending } = limitSpending(maxUsd);
const live = createAnthropicModel(process.env, fetch);
const saved = new RecordedModel(readRecordings(path), live.model);
const savedFirst: LanguageModel = {
  async generate(request, signal) {
    const reply = await saved.generate(request);
    return reply.ok ? reply : live.generate(request, signal);
  },
};
const recorder = new RecordingModel(savedFirst, live.model);
const ask = await createPipeline(recorder);
for (const question of questions) {
  const before = { usd: spending.usd, requests: spending.requests };
  const { status, error } = await ask(question, key.asOf);
  console.log(`${status}${error ? ` (${error.message})` : ""}, ${spending.requests - before.requests} requests, $${(spending.usd - before.usd).toFixed(4)}: ${question}`);
  if (error) process.exitCode = 1;
  // Saved after each question, so a later failure does not lose paid answers.
  writeRecordings(path, { ...readRecordings(path), ...recorder.recordings });
  if (spending.reached) {
    console.error(`Stopped at the limit of $${maxUsd}.`);
    process.exitCode = 1;
    break;
  }
}
console.log(`${Object.keys(recorder.recordings).length} replies saved to ${path}`);
console.log(`$${spending.usd.toFixed(4)} for ${spending.requests} requests, ${spending.inputTokens} tokens read, ${spending.outputTokens} written, slowest ${Math.max(0, ...spending.seconds).toFixed(1)} s`);
