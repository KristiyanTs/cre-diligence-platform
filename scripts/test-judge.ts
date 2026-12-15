import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { claimGroups } from "../evaluation/judge-claims.ts";
import { createPipeline } from "../evaluation/pipeline.ts";
import { parseAnswerKey } from "../evaluation/score.ts";
import { limitSpending } from "../evaluation/spending-limit.ts";
import { createAnthropicModel } from "../src/llm/anthropic-model.ts";
import { claimProblem } from "../src/synthesis/checks.ts";
import { CLAIM_JUDGE_PROMPT_ID, judgeRequest, verdictProblem, type Item } from "../src/synthesis/judge.ts";

// Gives the app's judge claims that are known to be true or false, and counts its errors. Needs credentials and costs money.
// Usage: node scripts/test-judge.ts --max-usd 1     Without --max-usd it only checks the claims, for free.

const { values } = parseArgs({ options: { "max-usd": { type: "string" } } });
const root = join(import.meta.dirname, "..");
const key = parseAnswerKey(readFileSync(join(root, "data", "answer-key.json"), "utf8"));
const ask = await createPipeline(null);

const order = (text: string) => createHash("sha256").update(text).digest("hex");
const groups = [];
for (const { question, claims } of claimGroups) {
  const asked = key.questions.find((q) => q.id === question && q.split === "dev");
  if (!asked) throw new Error(`${question} is not a development question`);
  const { pack } = await ask(asked.question, key.asOf);
  // Mixed in a fixed order, so the position says nothing about the truth.
  const items = claims.toSorted((a, b) => order(a.text).localeCompare(order(b.text))).map(({ text, error, cites }, index) => {
    const citations = cites.map((cite) => (typeof cite === "string" ? { id: cite, quote: null } : { id: cite[0], quote: cite[1] }));
    const item: Item = { number: index + 1, text, claim: { text, citations, main: true } };
    return { item, error };
  });
  for (const { item } of items) {
    const problem = claimProblem(item.claim!, pack);
    if (problem) throw new Error(`${question}, "${item.text}" ${problem}. The judge would never see it`);
  }
  groups.push({ question, pack, items });
}
const all = groups.flatMap((g) => g.items);
console.log(`${all.filter((i) => !i.error).length} true and ${all.filter((i) => i.error).length} false claims pass the checks in code.`);

const maxUsd = Number(values["max-usd"] ?? 0);
if (maxUsd > 0) {
  const { fetch, spending } = limitSpending(maxUsd);
  const model = createAnthropicModel(process.env, fetch);
  const verdicts: { question: string; text: string; error: string | null; shown: boolean; reason: string | null }[] = [];
  let failed = 0;
  for (const { question, pack, items } of groups) {
    const asked = items.map((i) => i.item);
    const reply = await model.generate(judgeRequest(asked, pack));
    if (!reply.ok) {
      failed++;
      console.error(`${question}: ${reply.failure.message}`);
      continue;
    }
    for (const { item, error } of items) {
      const reason = verdictProblem(item.number, asked, reply.value);
      verdicts.push({ question, text: item.text, error, shown: reason === null, reason });
    }
  }
  const wrong = verdicts.filter((v) => v.shown === (v.error !== null));
  const total = (isFalse: boolean) => verdicts.filter((v) => (v.error !== null) === isFalse).length;
  const falseShown = wrong.filter((v) => v.error !== null).length;
  console.log(`False claims shown: ${falseShown} of ${total(true)}. True claims withheld: ${wrong.length - falseShown} of ${total(false)}. Failed requests: ${failed}.`);
  for (const v of wrong) console.log(v.error ? `  SHOWN (${v.error}): ${v.text}` : `  WITHHELD: ${v.text} It ${v.reason}`);
  const { usd, requests, inputTokens, outputTokens } = spending;
  console.log(`$${usd.toFixed(4)} for ${requests} requests, ${inputTokens} tokens read, ${outputTokens} written`);
  const date = new Date().toISOString();
  const path = join(root, "evaluation", "results", `${date.replaceAll(":", "-").slice(0, 19)}-judge-${model.model}.json`);
  writeFileSync(path, `${JSON.stringify({
    date, model: model.model, promptVersion: CLAIM_JUDGE_PROMPT_ID, usd, failed,
    falseClaims: { shown: falseShown, total: total(true) }, trueClaims: { withheld: wrong.length - falseShown, total: total(false) }, verdicts,
  }, null, 2)}\n`);
  console.log(`Written to ${path}`);
}
