# Assumptions and open questions

## Assumptions

The brief leaves these open. Each was settled so that a wrong guess is visible to the analyst.

| Assumption | Why | If it is wrong |
|---|---|---|
| "Today" is 2026-12-01, the date of the registry extract | Answers stay the same on every run | Set `REGISTRY_DATE` in the code, or pick an earlier date on the page |
| The registries are complete and correct | They are the only structured source | A lien missing from the file is missing from the answer. The app cannot know |
| A registry outranks an owner's statement | An owner has a reason to understate debts | The statement is still shown beside the record |
| A registry does **not** outrank a city's zoning disclosure | Either may be out of date | The app shows both and asks for confirmation |
| Control means owning more than 50%, directly or through controlled companies | The usual majority test | Control by contract or by a managing partner is missed. Smaller stakes are shown as links |
| A lien on an affiliate does not burden the parcel | It is secured elsewhere | It is shown as the affiliate's, never counted as the parcel's |
| A similar name is only a lead | "Harbour Point Holdings" resembles two companies | Shown as a possible match for a person to settle |
| Mitigation in an inspection report is the consultant's advice | Only an order or a recorded covenant binds | Each answer says which it is |
| Work is unfinished unless a document says it was done | A false "done" costs more than a needless check | One extra item to check |
| Documents are in English and contain text | So is the seed data | A scanned page is reported as unreadable |
| Analysts may send passages to the AI provider | The brief suggests hosted models | Run without a key. Nothing is sent |
| Documents may contain text aimed at an AI | Sellers supply some of them | Recognized instructions are removed and labeled |

## Questions for the analysts

| Question | What the app does until then |
|---|---|
| When the registry and a city disclosure name different zoning, whose word settles it? | Shows what each would allow, without choosing |
| Which mistake is worse: a missed risk or too many warnings? | Assumes a missed risk, so it shows more |
| Does your firm count 50% exactly, or a managing partner, as control? | Counts only more than 50% |
| How old may an inspection report be? | Shows the date and sets no limit |
| Which documents must be on file before a purchase? | Expects an inspection report and a zoning disclosure |
| What do real documents look like, and how many are scans? | Reads text PDFs, and shows what it cannot interpret |
| May documents leave your network? | Sends passages only if a key is set |
| Who may see which deal, and must questions be logged? | No accounts and no log |

## Questions the project still has to answer

| Question | How to answer it | Status |
|---|---|---|
| How good are the AI's answers? | Label the claims of both saved runs by hand | 33 of 37 expected facts with Opus and 30 with Haiku, as counted by Claude Code. No hand labels |
| How often does the judge accept a false claim? | Add subtler claims, and false ones that a model really wrote | 0 of 36 with both models. The real rate could still be up to 8% |
| Does AI extraction find more statements than rules, without inventing any? | Run `scripts/extract-claims.ts` and compare both on the unfamiliar PDFs | Not run |
| Is the cheaper model good enough? | Repeat the runs, then label both by hand | As a judge it did as well as Opus. As a writer it stated 3 fewer facts, at about 30 times lower cost. One run each |
| Why does the judge withhold true claims? | Read its reasons and adjust its prompt, then run again | 3 in the two runs |
| Do scores hold on unseen questions? | Run the 7 held-out questions once, at the end | Run once without AI |

## Cost of an answer

| | Opus 5.5 | Haiku 5.5 |
|---|---|---|
| Costliest of 15 questions | $0.29 | $0.009 |
| Average of the 12 that reached the AI | $0.13 | $0.004 |

Measured on 2026-12-14 from the cost OpenRouter reported. [Its listed prices](https://openrouter.ai/api/v1/models) per million tokens were $4 read and $20 written for Opus, $0.10 and $0.50 for Haiku. An answer takes at most four requests. More evidence costs more: the costliest question covered all six parcels.
