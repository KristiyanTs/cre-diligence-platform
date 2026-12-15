# Property check

Search 5,000 properties, or start from a problem, and see what you can build on a property, what is owed on it, who owns it and what needs fixing. Or type a question. The app checks ownership, zoning and lien registries together with inspection reports and zoning disclosures, and gives a source for every claim. When sources disagree or evidence is missing, it says so.

A question only finds what it is about, and the costly mistakes are the ones nobody thought to ask about. So the app checks every property without AI, and each answer lists what else is on record for the property.

![The first screen: a search, a street of buildings being checked, how many properties have each kind of problem, and the list](docs/screenshot.png)

![The page of one property: the answers to four questions, the debts with their proof, and a map](docs/property.png)

| Read more | |
|---|---|
| [How it works](docs/how-it-works.md) | One question from start to finish, with diagrams |
| [Decisions](docs/decisions.md) | What was chosen, what was rejected, and what would change it |
| [Assumptions and open questions](docs/assumptions-and-questions.md) | What the brief left open |
| [Graph schema](docs/graph.md) | Records, relations and the ownership traps |
| [Evaluation](evaluation/README.md) | How answers are scored, and known gaps |
| [Seed data](data/README.md) | Rules behind the answers, and planted traps |

All companies, parcels and documents are fictional. Six properties were written by hand, with traps and an answer key. A script made the other 4,994, to show that the app works at the size of a real portfolio.

## Where each requirement is met

| The brief asks for | Where |
|---|---|
| Ingestion of registries (JSON, CSV) and PDFs | `src/core/registry.ts`, `src/ingest` |
| Knowledge graph and queries | `src/core/graph.ts`, `src/core/queries.ts` |
| Vector retrieval and routing | `src/retrieval/search.ts`, `src/retrieval/router.ts` |
| AI answers with grounding safeguards | `src/synthesis`, described under [Safeguards](#safeguards) |
| Claims attributed to graph records or text passages | Numbered citations. Each opens the record's file and row, or the PDF page with the quote marked |
| Questions, findings, linked records and error states in the browser | `src/components`, tested in `tests/e2e` |
| Tests of graph extraction | `tests/graph.test.ts`, `tests/ingest-*.test.ts` |
| Tests of retrieval routing | `tests/router.test.ts`, `tests/retrieval*.test.ts` |
| Tests of AI failure modes | `tests/synthesis.test.ts`, `tests/llm.test.ts` |
| Sample data for both sources | `data/registries`, `data/documents`, and `data/portfolio` for size |

## Run it

Needs Node 24.

```
npm ci
npm run dev
```

Open http://localhost:3000. The first start downloads a 23 MB search model. If that fails, the app searches by keyword and says so. The maps need an internet connection but no key.

**Without an API key** the example questions show saved answers from Claude Opus 5.5. For any other question the app lists the records and passages it found, and no AI writes the answer. **For AI answers**, put `ANTHROPIC_API_KEY=...` or `OPENROUTER_API_KEY=...` in `.env.local`, or sign in with `ant auth login` and set `ANSWER_MODE=live`. See `.env.example`.

**To use your own data**, add PDFs to `data/documents` or rows to `data/registries` and restart. Files and rows that cannot be read are listed on the page. A saved answer is shown only while its evidence is unchanged.

**To put it on Vercel**, import the repository and set `ANSWER_MODE=recorded`. No key is needed: the example questions show their saved answers, and everything else works from the records. The public demo instead sets `ANSWER_MODE=live`, `SAVED_ANSWERS_FIRST=true`, `SAVED_ANSWERS_MODEL=claude-opus-5-5`, `ANTHROPIC_MODEL=claude-haiku-5-5` and an OpenRouter key with a spending limit. The example questions replay Opus's saved answers for free, and other questions get a live answer from Haiku, which is faster. In the evaluation run below a Haiku answer cost at most $0.009; Opus averaged $0.13. Each visitor gets up to 10 live answers an hour (`LIVE_ANSWERS_PER_HOUR`).

Three questions to try, on the page of any property. A question that names no property, such as "What about its liens?", is about the one on screen.

1. *Does Parcel A's historical zoning classification permit mixed-use development given the environmental mitigation requirements noted in recent inspection logs?* Old zoning allowed it, today's does not.
2. *Can Parcel B be redeveloped as standalone apartments?* The registry and the city's disclosure name different districts.
3. *What environmental mitigation does Parcel E need?* There is no inspection report, so the app declines to answer.

## Test it

```
npm test                 # unit and integration tests, offline
npm run typecheck && npm run lint
npx playwright install chromium && npm run test:e2e
```

Tests never call a paid model. Model replies in tests are written by hand, including false quotes, invented citations, refusals and timeouts.

## How it works

```mermaid
flowchart LR
  R[Registries<br>CSV and JSON] --> G[(Graph)]
  P[Documents] --> C[Passages] --> V[(Vectors and keywords)]
  P --> S[Statements with quotes] --> G
  Q[Question] --> T{Router}
  T --> G
  T --> V
  G --> E[Evidence pack]
  V --> E
  E --> M[Model writes claims]
  M --> K[Code checks citations,<br>quotes and values] --> J[Second model call judges<br>each claim against its evidence]
  J --> A[Answer with citations]
  E -- liens, permissions, covenants, unfinished repairs --> A
  G --> L[List of all properties<br>with their problems]
  G --> X[Risks of the parcel] -- what the answer does not cover --> A
```

Code decides what the records say: who controls a company, what was allowed on a date, which liens reach a parcel. The model explains those facts and connects them to the documents. It never works out zoning or ownership itself.

| Code | Job |
|---|---|
| `src/core` | Registries, graph, queries. Every query returns its evidence and any unreadable records |
| `src/ingest` | PDFs to pages, passages, quoted statements, and sentences it could not interpret |
| `src/retrieval` | Router, hybrid search, conflict detection, evidence pack. `property-summary.ts` and `risks.ts` find what to check on each parcel. `portfolio-search.ts` indexes a property's documents when they are first needed |
| `src/synthesis` | Prompt and checks |
| `src/server`, `src/app` | Startup, the list with its search and filters, and API routes |
| `src/components` | The page. `property-wording.ts` turns findings into short answers by fixed rules |

## Decisions

| Decision | Instead of | Why |
|---|---|---|
| Code works out zoning, control and liens | The AI works them out | These have one right answer, which code can compute and test |
| Graph in memory | Neo4j | Starts with one command |
| Passages linked from the graph come first, then search | Search alone | Finds 21 of 25 expected quotes. The best search alone finds 16 with about as many passages |
| Rules choose the route | An AI chooses | Free, instant and testable. Every answer lists the risks it leaves out, so a miss is visible |
| Rules extract document statements | An AI extracts them | Same result every time. What they cannot interpret is shown in the document's own words |
| A second AI call judges each claim | Word patterns | The patterns accepted a false "no liens" |

![Expected quotes found by each approach: keywords 11, both 14, vectors 16, the app 21 of 25](docs/charts/retrieval.svg)

## Safeguards

1. **Key records are always shown.** Liens, permissions, covenants and unfinished repairs come straight from the records, next to whatever the model writes. Those outside the question are listed under "Also check before you buy".
2. **Code checks what has an exact answer.** Each claim must cite evidence found for this question. Quotes must match the passage, and dates, amounts, percentages and zoning codes must appear in the cited evidence.
3. **A second model call judges meaning.** It sees each claim with its evidence and must call it supported. No clear verdict means the claim is withheld. If the call fails, no unjudged claim is shown.
4. **One correction.** Failed claims go back once. What still fails is listed as withheld, with the reason.
5. **Documents are untrusted.** Two PDFs contain instructions aimed at an AI. Recognized sentences are removed before the model reads them, and the page labels them.
6. **Gaps are reported.** Unreadable rows and files appear on the answers they affect. If nothing relevant was found, the model is not called.

The judge can be wrong. In a test it stopped all 36 false claims that pass the code checks, and withheld 2 of 36 true ones. With none missed in 36, the real miss rate could still be as high as 8%. If it approves a false claim that uses correct values, such as "LIEN-006 has been paid off", that claim is shown. The lien record shown beside it is the remaining safeguard. [evaluation/README.md](evaluation/README.md) lists the known gaps.

An answer takes two model requests, or four with a correction, and stops after 150 seconds.

## Evaluation

`data/answer-key.json` holds 22 questions: 15 for development and 7 held out for a final check. A reviewer ran the 7 once without a model, and nothing was changed in response. The first 15 were written before any application code. Their expected answers were extended, and 7 questions added, when the documents grew.

Both models ran once with the current prompt, on 2026-12-14:

| 15 development questions | No AI | Haiku 5.5 | Opus 5.5 |
|---|---|---|---|
| Correct status | 13/15 | 15/15 | 14/15 |
| Expected facts in the AI's claims | | 30/37 | 33/37 |
| Forbidden statements | | 0 | 0 |
| Claims withheld although true | | 1 | 2 |
| Questions that needed a correction | | 4 of 12 | 6 of 12 |
| Cost of the run | $0 | $0.05 | $1.56 |
| Costliest question | $0 | $0.009 | $0.29 |

All runs use the same evidence: 15/15 correct routes, 25/25 registry records and 21/25 quotes. Three questions stop before any AI call. The app uses Opus by default; `ANTHROPIC_MODEL=claude-haiku-5-5` switches.

Claude Code compared the claims with the expected facts. Nobody has labeled them by hand yet, and one run of 15 questions cannot rank the two models. The system was tuned on these questions, so expect lower scores on new ones. [evaluation/README.md](evaluation/README.md) has the details.

## Limits

- The seed data is clean, and 4,994 of the 5,000 properties come from a script, so they show speed and not accuracy. The evaluation covers only the six hand-made ones. Scanned PDFs would need text recognition first.
- Routing and statement extraction use English word lists. Documents in other layouts load if page 1 gives one clear date, and the app asks you to confirm what it read.
- Unusual wording about a restriction, zoning, a lien or required work is shown but not interpreted. A sentence that uses none of the expected words is only searchable. On two new PDFs, 6 of 9 important sentences were surfaced ([details](docs/how-it-works.md#reading-documents)).
- A question may cover up to 25 properties. One about all of them gets a pointer to the list and its filters instead.
- Everything is in memory. On a laptop, 5,000 properties load in about a second and a half. Growth beyond that is not measured.
- The map uses Google's embed address without a key. Google does not document that form, so it could stop working. The link to Google Maps beside it is documented. The positions are sample ones.
- It runs on Vercel at https://cre-diligence-platform.vercel.app. After a quiet spell the first request waits a few seconds while the server loads the records.
- Live answers were tested through OpenRouter only. The direct Anthropic connection uses the same SDK and is covered by offline tests.
- The page was designed for people new to property, but nobody new to property has tried it yet.
- There are no user accounts. The limit of live answers per visitor is kept in each server process and goes by network address, so it slows down a visitor but does not stop a determined one. The spending limit on the key is the real cap.
- No lawyer or planner has reviewed the rules. This supports diligence and does not replace it.

## How AI tools were used

I used Claude Code throughout: for research on the brief, the seed data, the code, the tests and this README. Separate agents built ingestion, retrieval, synthesis and the page against one shared contract (`src/server/contract.ts`), and other agents reviewed the result.

Its mistakes shaped the design:

- The first claim checker used word patterns to catch false statements about liens and permissions. A review showed it accepted "there are no liens on Parcel D" beside an active $128,400 lien, and rejected correct claims worded differently. The patterns were removed, and safeguards 1 and 3 replaced them.
- The first graph passed its tests but missed control split across two records, such as 30% plus 30%.
- One held-out question was run while the router was being built, so it moved to the development set.

Agents worked in parallel and their work was committed in slices, so commit times do not show how long a part took. Tests were checked by breaking the code on purpose and confirming that a test failed.
