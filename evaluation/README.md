# Evaluation

Two models answered the 15 development questions once each, on 2026-12-14, with prompt `synthesis-v4`:

| 15 development questions | No AI | Haiku 5.5 | Opus 5.5 |
|---|---|---|---|
| Correct status | 13/15 | 15/15 | 14/15 |
| Expected facts in the AI's claims | | 30/37 | 33/37 |
| Forbidden statements | | 0 | 0 |
| Claims withheld although true | | 1 | 2 |
| Questions that needed a correction | | 4 of 12 | 6 of 12 |
| Cost of the run | $0 | $0.05 | $1.56 |
| Costliest question | $0 | $0.009 | $0.29 |

`results/` holds both runs, the two runs with the previous prompt, and the baseline without AI. `recordings.json` holds the models' real replies, so both current runs can be repeated for free.

**How the facts were counted.** Claude Code read the AI's claims next to the answer key's 37 expected facts for the 12 questions that reached a model. A fact counts only if a claim states it, even when the page shows it elsewhere as a record. This is a reading by an AI, not an independent label.

**What was missing:**

- Both models left out the definition of mixed use in Q01, and that the Q06 judgment could reach the parcel.
- Opus wrote two more expected facts, but each was inside a claim that the judge withheld: in Q01 that the mitigation is a consultant's recommendation, and in Q05 that the asbestos tile must go before renovation.
- Haiku also left out five others. In Q01: that mixed use was conditional before 2012, and that the 2026 report outweighs the 2017 one. In Q04, the full ownership chain. In Q06, the second company the judgment could mean. In Q20, that the tile is intact.

**What went wrong:**

- The judge withheld three claims that were right in substance, one by Haiku and two by Opus. Both of Opus's said "not a recorded restriction", which is more than the reports say.
- Opus marked Q20, whether the asbestos has been dealt with, as lacking evidence. The key expects an answer: no document shows it was removed. The claims themselves say so.

No false claim was seen among those shown, so these runs say nothing about how often the judge stops one. The judge test below does.

## What changing the prompt did

With `synthesis-v3` the answers were correct, but they listed findings and left the conclusion to the reader. `synthesis-v4` asks that the first claim answer the question itself. One code fix went in with it: the app no longer withholds a gap it had already reported itself (Q16).

The first claim for Q01 from Opus, before and after:

> **v3:** As of 2026-12-01, the registry zones Parcel A (PE-1001) as LI-1 Light Industrial, and mixed use is prohibited under that zoning.

> **v4:** No. Parcel A's historical CG-2 General Commercial zoning allowed mixed use (conditional from 2004-03-01, by right from 2012-01-01), but since 2019-07-01 the parcel has been zoned LI-1 Light Industrial, where mixed use is prohibited, and earlier uses are not carried forward to new projects. Because zoning already prohibits mixed use, the vapor mitigation does not change the answer [...]

| 15 development questions | Haiku v3 | Haiku v4 | Opus v3 | Opus v4 |
|---|---|---|---|---|
| Correct status | 15/15 | 15/15 | 14/15 | 14/15 |
| Expected facts | 31/37 | 30/37 | 33/37 | 33/37 |
| Forbidden statements | 0 | 0 | 0 | 0 |
| Claims withheld although true | 1 | 1 | 2 | 2 |
| Questions that needed a correction | 4 of 12 | 4 of 12 | 5 of 12 | 6 of 12 |
| Cost | $0.05 | $0.05 | $1.33 | $1.56 |

The new prompt was kept because the answers are more direct and the default model lost no facts. Haiku lost one. With one run each, a difference of one fact or one correction may be chance.

## Testing the judge

`judge-claims.ts` holds 36 true and 36 false claims about the seed data. All 72 pass the checks in code, so only the judge stands between the false ones and the page. They include paid-off liens, finished repairs that are not finished, swapped lenders, past zoning given as today's, a quote that leaves out "not", and a claim that says it was already verified. Each model judged them once, on 2026-12-14:

| Judge test, 72 claims | Haiku 5.5 | Opus 5.5 |
|---|---|---|
| False claims let through | 0 of 36 | 0 of 36 |
| True claims withheld | 1 of 36 | 2 of 36 |
| Cost | $0.007 | $0.27 |

`npm run test-judge -- --max-usd 1` repeats it. Without `--max-usd` it only confirms, for free, that every claim passes the code checks.

What it does not show:

- None missed in 36 still allows a miss rate of up to 8%, at 95% confidence.
- Claude Code wrote the claims, and each has one clear error. A real model's mistakes may be subtler.
- Half the claims are false. In real answers false claims are rare, and the judge may be less alert.

The 7 held-out questions were run once without a model by a code reviewer on 2026-12-12; nothing was changed in response.

## Run it

`evaluation/pipeline.ts` connects the evaluation to the app. Put an Anthropic or OpenRouter key in `.env.local`, or sign in with `ant auth login`.

```
npm run evaluate -- --model live              # 15 development questions
npm run evaluate -- --model live --judge      # also asks a model to judge meaning
npm run evaluate -- --model none              # the app without AI, as a baseline
npm run evaluate -- --model live --holdout    # 7 held-out questions, for a final check only
npm run record -- --max-usd 3      # saves live replies, claims and verdicts, to recordings.json
npm run evaluate -- --model recorded          # replays them
```

Each run writes a JSON file and a sheet for hand labels to `results/`, with the date, commit, prompt versions and model. `record` stops once the cost OpenRouter reports reaches the limit, and never pays twice for a saved reply. `ANTHROPIC_MODEL` picks the model. Live runs cost money: each question takes two to four model requests, and `--judge` adds one per item.

## What code scores

Results are raw counts per category. With 15 questions, one answer moves a percentage by about 7 points.

| Score | Meaning |
|---|---|
| status | The response status equals the expected one |
| route | Retrieval chose the expected sources |
| records | Required registry records that are behind a retrieved fact |
| passages | Required quotes that are inside a retrieved passage from the right page |
| citations | Citations that point to retrieved evidence and, for passages, quote it exactly |
| factsPerQuestion, passagesPerQuestion | Average number returned. Full recall is easy when everything is returned, so read `records` and `passages` next to these |
| wronglyAnswered | Should have abstained and did not |
| wronglyRefused | Should have answered and abstained |
| failed | The model or the app failed. Counted apart from abstaining |

Baseline without AI, for the eight development questions that expect quotes:

![Found and missed quotes per question: Q01 misses 3 of 8, Q05 misses 1 of 5, the rest miss none](../docs/charts/quotes-by-question.svg)

The app removes claims with bad citations before anyone sees them, so `citations` should always be full. A lower count is a bug. `removedClaims` in the JSON lists what was withheld in the end. Claims corrected on the second attempt are not counted. Without a model there are no claims, so `citations` is 0 of 0.

## What people and the judge score

Three things need judgment: whether the cited evidence supports each claim, whether each expected fact is in the answer, and whether the answer does something it must not. "The answer" is what the page shows as one: key facts, conflicts and the AI's claims.

1. Fill in `human_verdict` in the `-labels.csv` file with `yes`, `no` or `unknown`. The sheet leaves out the judge's verdicts so they cannot influence you.
2. With `--judge`, a model gives its own verdict on each item. It may say `unknown`, and a failed call is `unknown` with the reason.
3. Compare them with `npm run evaluate -- --agreement evaluation/results/<run>.json`. A `yes/no` pair means the judge accepted what a person rejected.

Until agreement has been measured, treat the judge's verdicts as a guide to what to read first.

## Limits

- 22 questions about fictional data show whether known traps are handled. They do not estimate an error rate on real properties.
- The model that writes claims, the app's judge and the `--judge` grader are the same model, and may share blind spots. Only hand labels are independent.
- One run shows one sample. The same question can get a different answer next time.
- The seed data, questions and prompt were written for the same project. Development scores will look better than scores on new data.
- The holdout loses its value once the prompt is changed in response to it.

## What the app checks on every answer, and what it cannot

1. **Code, exact checks.** Every claim needs a citation that exists and, for a passage, an exact quote of at least 20 characters. Dates, amounts, percentages, zoning codes and record IDs must be in the cited evidence. A sentence that `src/ingest/instructions.ts` recognizes as written for software cannot be quoted, and is taken out of the passages both requests receive.
2. **A second model request, meaning.** The judge (`src/synthesis/judge.ts`) gets each remaining claim with the evidence it cites and all key facts, and answers supported, contradicted or not supported. It also checks that "missing evidence" the AI suggests states no finding. Anything without exactly one verdict is withheld. If any verdict has a number that was never given out, all are withheld.
3. **Code, what is always shown.** Key facts (liens, permissions, covenants, unfinished mitigation) and conflicts come from the evidence, not from the AI. The page shows them whatever the AI writes. Code writes the summary, which describes the state of the answer and repeats no claim.

Withheld claims are listed with the reason. If the judge fails on the first attempt, no claim is shown and the status is `model_error`.

**Requests and time.** One attempt is two requests. A second attempt follows if a claim failed or the draft could not be read, so the most is four requests. The SDK retries quick errors once, but not timeouts. Each call may take 120 seconds, and the whole answer stops after 150 seconds. If time runs out during the second attempt, the checked claims of the first stay and the failure is shown. The judge runs at medium effort, the writer at high. Neither setting has been measured.

**Errors that only the judge can stop.** Code used to look for wordings such as "no liens" or "is allowed". That missed false claims and withheld true ones, so it was removed. These now pass if the judge is wrong:

- A denial or reversal that uses the right values: "LIEN-006 has been paid off", "title is free and clear".
- Required work reported as done, or a past rule as today's.
- Two liens with their holders swapped, wrong names, number words ("all four probes") and small plain numbers.
- An exact quote that leaves out a "not" just before it.
- Text in a claim or passage that persuades the judge, including planted text that the detector does not recognize.
- Verdicts given under each other's valid numbers.

A claim rejected on the first attempt can be written again on the second, which gives the judge a second chance to be wrong. Key facts beside a false claim let the reader notice it, but do not stop it. The judge stopped every one of 36 such claims in [its test](#testing-the-judge), which is too few to call it safe.

## Tests

The tests in `tests/synthesis*.test.ts` and `tests/llm.test.ts` use replies written by hand. They show how the code reacts to bad output. They say nothing about how often a real model produces it.
