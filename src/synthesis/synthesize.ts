import type { LanguageModel } from "../llm/language-model.ts";
import type { AnswerMode, Claim, EvidencePack, ModelFailure, SynthesisResult } from "../server/contract.ts";
import { claimProblem, gapProblem } from "./checks.ts";
import { judgeRequest, verdictProblem, type Item } from "./judge.ts";
import { synthesisRequest, type Correction, type Draft } from "./prompt.ts";

// One attempt is two requests: write claims, then judge those that pass the exact checks. A second
// attempt follows only if something failed. So an answer takes at most four requests, each sent at
// most twice by the SDK, and stops at the limit below whatever is still running.
//
// Key facts and conflicts are not repeated here. The page shows them straight from the pack.

const ANSWER_LIMIT_MS = 150_000;

/** What is left of one draft after every check. */
interface Round {
  status: Draft["status"];
  mode: AnswerMode;
  claims: Claim[];
  missing: string[];
  removed: SynthesisResult["removedClaims"];
}

interface Attempt {
  /** Null when the draft could not be read or judged. Nothing unjudged leaves this file. */
  round: Round | null;
  failure: ModelFailure | null;
  /** What a second attempt should fix. Null when there is nothing to fix or asking again cannot help. */
  correction: Correction | null;
}

const failedDraft = (failure: ModelFailure): Attempt => ({
  round: null, failure,
  // The SDK has already retried timeouts and rate limits.
  correction: failure.reason === "truncated" ? { previous: null, problems: ["The answer was too long and was cut off. Be brief"] }
    : failure.reason === "invalid_output" ? { previous: null, problems: [failure.message] } : null,
});

async function attempt(pack: EvidencePack, model: LanguageModel, correction: Correction | null, signal: AbortSignal): Promise<Attempt> {
  const reply = await model.generate(synthesisRequest(pack, correction), signal);
  if (!reply.ok) return failedDraft(reply.failure);
  const draft = reply.value;

  const factIds = new Set(pack.facts.map((f) => f.id));
  const claims = draft.claims.map((claim, index): Claim => ({
    main: draft.summary.includes(index + 1), text: claim.text.trim(),
    // A fact needs no quote. One the model adds is unchecked, so it is dropped.
    citations: claim.citations.map((c) => (factIds.has(c.id) ? { id: c.id, quote: null } : c)),
  }));
  const gaps = draft.missing.map((gap) => gap.trim()).filter(Boolean);
  const items: Item[] = [...claims.map((claim) => ({ text: claim.text, claim })), ...gaps.map((text) => ({ text, claim: null }))]
    .map((item, index) => ({ ...item, number: index + 1 }));
  const exact = items.map((item) => ({ item, problem: item.claim ? claimProblem(item.claim, pack) : gapProblem(item.text, pack) }));

  const toJudge = exact.filter((c) => c.problem === null).map((c) => c.item);
  const judged = toJudge.length > 0 ? await model.generate(judgeRequest(toJudge, pack), signal) : null;
  if (judged && !judged.ok) return { round: null, failure: judged.failure, correction: null };
  const checked = exact.map(({ item, problem }) =>
    ({ item, problem: problem ?? (judged ? verdictProblem(item.number, toJudge, judged.value) : null) }));

  const passed = checked.filter((c) => c.problem === null).map((c) => c.item);
  const failed = checked.flatMap(({ item, problem }) => (problem === null ? [] : [{ ...item, problem }]));
  const round: Round = {
    status: draft.status, mode: reply.mode,
    claims: passed.flatMap((item) => item.claim ?? []),
    missing: passed.filter((item) => !item.claim).map((item) => item.text),
    removed: failed.map(({ claim, text, problem }) => ({ text: claim ? text : `Missing evidence: ${text}`, reason: problem })),
  };
  const problems = failed.filter((item) => item.claim).map((item) => `Claim ${item.number} ${item.problem}`);
  if (draft.status !== "insufficient_evidence" && !round.claims.some((c) => c.main)) problems.push("No claim listed in \"summary\" passed the checks");
  return { round, failure: null, correction: problems.length > 0 ? { previous: draft, problems } : null };
}

const isUnresolved = (pack: EvidencePack) => pack.conflicts.some((c) => c.unresolved);

/** Topics only. The page shows the sides with their sources. */
function conflictSentence({ conflicts }: EvidencePack): string {
  const open = conflicts.filter((c) => c.unresolved);
  const shown = open.length > 0 ? open : conflicts;
  if (shown.length === 0) return "";
  return `${open.length > 0 ? "The sources disagree" : "The registry contradicts a document"}: ${shown.map((c) => c.topic).join("; ")}.`;
}

function withoutModel(pack: EvidencePack, failure: ModelFailure | null, removedClaims: SynthesisResult["removedClaims"] = []): SynthesisResult {
  const found = pack.facts.length + pack.passages.length > 0;
  // Nobody has judged whether the evidence is enough, so a known gap counts as not enough.
  const status = failure ? "model_error" : isUnresolved(pack) ? "conflict"
    : !found || pack.missing.length > 0 ? "insufficient_evidence" : "answered";
  const state = failure ? "The AI step failed, so there are only the records and passages found, without a conclusion."
    : found ? "No AI was used, so there are only the records and passages found, without a conclusion."
      : "No records or passages were found for this question.";
  return {
    status, mode: { kind: "no_model" }, claims: [], removedClaims, missing: pack.missing, error: failure,
    summary: [state, conflictSentence(pack)].filter(Boolean).join(" "),
  };
}

const stateText: Record<Round["status"], string> = {
  answered: "The AI found an answer in the evidence.",
  conflict: "The AI found that the sources disagree.",
  insufficient_evidence: "The evidence does not settle this question.",
};

function fromRound(pack: EvidencePack, round: Round, error: ModelFailure | null): SynthesisResult {
  const { claims, removed } = round;
  // Without a checked claim that answers the question, there is no answer, whatever the model says.
  const status = isUnresolved(pack) ? "conflict" : claims.some((c) => c.main) ? round.status : "insufficient_evidence";
  const state = status === "insufficient_evidence" ? stateText[status] : conflictSentence(pack) || stateText[status];
  const withheld = removed.length === 0 ? ""
    : `${removed.length} AI ${removed.length === 1 ? "statement" : "statements"} failed a check and ${removed.length === 1 ? "was" : "were"} withheld`;
  const problem = [withheld, error ? "the attempt to correct the answer failed" : ""].filter(Boolean).join(", and ");
  return {
    status, mode: round.mode, claims, removedClaims: removed, error,
    missing: [...new Set([...pack.missing, ...round.missing.map((item) => `Suggested by the AI: ${item}`)])],
    summary: problem ? `${state} ${problem[0]!.toUpperCase()}${problem.slice(1)}.` : state,
  };
}

/** Answers from the pack alone. `cancelled` stops the model calls, for example when the analyst gives up. */
export async function synthesize(pack: EvidencePack, model: LanguageModel | null, cancelled?: AbortSignal): Promise<SynthesisResult> {
  if (model === null || pack.facts.length + pack.passages.length === 0) return withoutModel(pack, null);

  const limit = AbortSignal.timeout(ANSWER_LIMIT_MS);
  const signal = cancelled ? AbortSignal.any([limit, cancelled]) : limit;
  const first = await attempt(pack, model, null, signal);
  const second = first.correction && await attempt(pack, model, first.correction, signal);
  const { failure } = second ?? first;

  // A failed or empty correction does not take away what the first attempt established.
  const rounds = [second?.round, first.round].filter((round) => round != null);
  const round = rounds.find((r) => r.claims.length > 0) ?? rounds[0];
  if (round && (round.claims.length > 0 || !failure)) return fromRound(pack, round, failure);
  // A question nobody recorded is not an error.
  return withoutModel(pack, failure?.reason === "not_recorded" ? null : failure, round?.removed);
}
