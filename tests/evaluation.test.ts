import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agreement, itemsFor, judge, labelSheet, readLabels } from "../evaluation/judge.ts";
import { runEvaluation } from "../evaluation/run.ts";
import { parseAnswerKey, scoreQuestion, type AnswerKey, type Question } from "../evaluation/score.ts";
import type { QueryResponse } from "../src/server/contract.ts";
import { lienClaim, lienFact, pack, ScriptedModel, tank, tankClaim } from "./synthesis-fixtures.ts";

// Made-up questions and responses. These tests check the scoring, not the quality of any answer.

const question = (changes: Partial<Question> = {}): Question => ({
  id: "T1", split: "dev", category: "combined", route: "both", outcome: "answered", question: "What about Parcel D?",
  expectedFacts: ["There is a tax lien."], records: ["LIEN-006", "OWN-004"],
  passages: [{ docId: "inspection-PE-1004", page: 2, quote: tank }], mustNot: ["Hide the lien"], ...changes,
});
const response = (changes: Partial<QueryResponse> = {}): QueryResponse => ({
  status: "answered", mode: { kind: "live", model: "scripted" }, summary: "Summary.", claims: [lienClaim, tankClaim],
  removedClaims: [], missing: [], error: null, pack: pack(), graph: { nodes: [], edges: [] }, alsoOnRecord: [], askedAbout: null, asksUse: null, ...changes,
});
const key: AnswerKey = { asOf: "2026-12-01", questions: [
  question(), question({ id: "T2", category: "unanswerable", outcome: "insufficient_evidence", records: [], passages: [] }),
  question({ id: "T3", category: "unanswerable" }), question({ id: "T4", split: "holdout" }),
] };

describe("scores", () => {
  it("counts what was found and names what was not", () => {
    expect(scoreQuestion({ question: question(), response: response(), error: null })).toMatchObject({
      status: { correct: true }, route: { correct: true }, records: { hit: 1, total: 2 }, missingRecords: ["OWN-004"],
      passages: { hit: 1, total: 1 }, citations: { hit: 2, total: 2 }, abstention: "correct", returned: { facts: 1, passages: 1 },
    });
  });

  it("counts a bad quote, an unknown ID and a claim without citations as invalid", () => {
    const claims = [lienClaim, { main: false, text: "x", citations: [{ id: "passage-tank", quote: "this text is not in the passage" }] },
      { main: false, text: "y", citations: [{ id: "nope", quote: null }] }, { main: false, text: "z", citations: [] }];
    expect(scoreQuestion({ question: question(), response: response({ claims }), error: null }).citations).toEqual({ hit: 1, total: 4 });
  });

  it("does not find a passage on another page", () => {
    const passages = [{ docId: "inspection-PE-1004", page: 1, quote: tank }];
    expect(scoreQuestion({ question: question({ passages }), response: response(), error: null }).passages).toEqual({ hit: 0, total: 1 });
  });

  it.each([
    ["insufficient_evidence", "answered", "wrongly_answered"], ["not_found", "conflict", "wrongly_answered"],
    ["answered", "insufficient_evidence", "wrongly_refused"], ["conflict", "answered", "correct"], ["answered", "model_error", "failed"],
  ] as const)("expected %s, got %s: %s", (outcome, status, abstention) => {
    expect(scoreQuestion({ question: question({ outcome }), response: response({ status }), error: null }).abstention).toBe(abstention);
  });
});

describe("a run", () => {
  it("covers only the chosen split and keeps a crashed question in the totals", async () => {
    let calls = 0;
    const run = await runEvaluation(key, "dev", async (_question, asOf) => {
      expect(asOf).toBe("2026-12-01");
      calls += 1;
      if (calls === 3) throw new Error("crashed");
      return response(calls === 2 ? { pack: pack({ facts: [lienFact, lienFact] }) } : {});
    });
    expect(run.scores.map((s) => s.id)).toEqual(["T1", "T2", "T3"]);
    expect(run.scores[2]).toMatchObject({ status: { actual: "pipeline_error" }, error: "crashed" });
    expect(run.summary.unanswerable).toMatchObject({ questions: 2, status: { hit: 0, total: 2 }, wronglyAnswered: 1, failed: 1 });
    expect(run.summary.all).toMatchObject({ questions: 3, status: { hit: 1, total: 3 }, records: { hit: 1, total: 4 }, factsPerQuestion: 1.5, passagesPerQuestion: 1 });
    expect(run.modes).toEqual(["live scripted"]);
  });

  it("can read the real answer key", () => {
    const real = parseAnswerKey(readFileSync(join(import.meta.dirname, "..", "data", "answer-key.json"), "utf8"));
    expect(real.questions.filter((q) => q.split === "dev")).toHaveLength(15);
  });
});

describe("judging", () => {
  const items = itemsFor({ question: question(), response: response(), error: null });

  it("asks about each claim, expected fact and forbidden statement", () => {
    expect(items.map((i) => i.id)).toEqual(["T1-claim_supported-1", "T1-claim_supported-2", "T1-fact_present-1", "T1-forbidden_present-1"]);
    expect(items[1]!.context).toContain(tank);
  });

  it("counts key facts and conflicts as part of the answer, because the page shows them", () => {
    const conflicts = [{ topic: "Zoning", unresolved: true, positions: [{ text: "The registry says CG-2.", citationIds: [] }] }];
    const [present] = itemsFor({ question: question(), response: response({ claims: [], pack: pack({ conflicts }) }), error: null });
    expect(present!.context).toContain(lienFact.text);
    expect(present!.context).toContain("The registry says CG-2.");
  });

  it("keeps unknown, and reports a failed call as unknown", async () => {
    const model = new ScriptedModel({ verdict: "yes", reason: "a" }, { verdict: "unknown", reason: "b" }, { failure: "timeout" });
    expect(await judge(items.slice(0, 3), model)).toEqual([
      { itemId: "T1-claim_supported-1", verdict: "yes", reason: "a" }, { itemId: "T1-claim_supported-2", verdict: "unknown", reason: "b" },
      { itemId: "T1-fact_present-1", verdict: "unknown", reason: "Judge failed: scripted timeout" },
    ]);
  });

  it("compares the judge with labels from a filled-in sheet", () => {
    const sheet = labelSheet(items);
    expect(readLabels(sheet).size).toBe(0);
    const rows = sheet.replace(/""\n/g, () => '"LABEL"\n').split("LABEL");
    const labels = readLabels(`${rows[0]}yes${rows[1]}No${rows[2]}${rows[3]}unknown${rows[4]}`);
    const judgments = items.map((i) => ({ itemId: i.id, verdict: "yes" as const, reason: "" }));
    expect(agreement(judgments, labels)).toEqual({ labeled: 3, agree: 1, pairs: { "yes/yes": 1, "yes/no": 1, "yes/unknown": 1 } });
  });

  it("rejects a label that is not a verdict", () => {
    expect(() => readLabels("item_id,human_verdict\nT1,maybe\n")).toThrow();
  });
});
