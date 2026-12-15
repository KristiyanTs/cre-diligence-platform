# Decisions

Each entry gives the choice, what else was considered, and what would change it. The graph schema has [its own page](graph.md).

## The principle behind the rest

**Code decides what the records say. The AI explains it.** Whether a use was allowed in 2015, or whether a lien reaches a parcel, has one right answer that code can compute and test. An AI gives that answer most of the time, which is not good enough for a purchase.

```mermaid
flowchart LR
  subgraph Code [Code: same result every time]
    A[Zoning on a date]
    B[Who controls a company]
    C[Which liens reach a parcel]
    D[Where sources disagree]
  end
  subgraph AI [AI: checked before it is shown]
    E[Connect a report's finding<br>to the question]
    F[Explain in plain sentences]
    G[Say what evidence is missing]
  end
  Code --> AI
```

## Architecture

| Choice | Considered | Why | Would change if |
|---|---|---|---|
| One Next.js app | Separate frontend and API server | One command to run. The API routes only call one interface, `Workbench`, so they can move | Other systems need the API |
| Graph in memory, built at startup | Neo4j, Postgres | 22,481 records and 26,014 relations load in about a second and a half. No Docker for the reviewer | Data outgrows one process, or several people edit it |
| Vectors in memory | LanceDB, Chroma | 81 passages of the main documents, plus those of the property asked about. Comparing them is instant | Tens of thousands of passages (ASSUMPTION: not measured) |
| Local search model | An embedding API | No second key, and indexing sends nothing out | Better recall is worth sending documents to a vendor |
| Anthropic SDK directly | LangChain, LlamaIndex | The app makes two kinds of request, each with a schema | It needs several providers or agents with tools |
| A property's own documents are indexed at the first question about it | Index all 5,712 documents at the start | The start would wait for documents nobody asks about. The price: a question cannot search the text of every property at once | Analysts need to search all reports by wording |
| No AI agent choosing its own steps | An agent that calls the graph and search as tools | Fixed steps can be tested, take at most four requests, and cannot skip the lien check | Questions need steps nobody can list in advance |

## Retrieval

![Expected quotes found by each approach: keywords 11, both 14, vectors 16, the app 21 of 25](charts/retrieval.svg)

| Expected quotes found, of 25 | 8 passages | 12 passages |
|---|---|---|
| Keywords alone | 10 | 11 |
| Keywords and vectors | 11 | 14 |
| Vectors alone | 13 | 16 |
| Graph links, then search: the app, 12.6 passages on average | | 21 |

All rows use the parcel filter. `node scripts/measure-retrieval.ts 12` prints the search rows.

| Choice | Considered | Why | Would change if |
|---|---|---|---|
| Passages linked from the graph come first | Search alone | Search often missed the sentence that states a required repair | |
| Keep keywords next to vectors | Vectors alone, which score higher here | Keywords still work if the model cannot load, and match IDs and ordinance numbers exactly. The price is two quotes at 12 passages | Real questions show the same loss. Then use keywords only for IDs and as a fallback |
| Rules choose the route | An AI chooses | Free, instant, testable | Real analysts' wording is often misrouted |
| List the risks an answer leaves out | Trust the route | Rules will miss some wordings. This makes a miss visible | |

## Documents

| Choice | Considered | Why | Would change if |
|---|---|---|---|
| Rules extract statements | An AI extracts them at startup | Free and repeatable, and a missed sentence can be traced to a rule. They fit few wordings | The paid extraction, `scripts/extract-claims.ts`, proves more complete. It is written and not yet run |
| Show sentences the rules cannot interpret | Guess their meaning, or stay silent | A wrong ban and a missed ban both cost money. The document's own words do neither | |
| Read details from the text if the header differs, and ask for confirmation | Reject the file | Real PDFs do not share a header. Two possible parcels or dates are never chosen between | |
| Document statements never overwrite registries | Merge them into one record | A disagreement is a finding. Merging would hide it | |

## Answers

| Choice | Considered | Why | Would change if |
|---|---|---|---|
| A second AI call judges each claim | Word patterns in code | The patterns accepted "there are no liens on Parcel D" beside an active $128,400 lien | Measured judge errors are too high. Then withhold AI text on liens and permissions |
| Key records always shown | Only the AI's text | Limits the harm when the judge is wrong | |
| One correction | None, or several | Six of 12 Opus answers and four of 12 Haiku answers needed one. More would add cost and time | Live runs show a second correction helps |
| Withheld claims are listed | Drop them silently | The analyst can judge the reason | |
| Opus 5.5 by default | Haiku 5.5, about 30 times cheaper in our run | Opus stated 33 of 37 expected facts, Haiku 30. A missed fact costs far more than $0.13 | Repeated runs show that Haiku misses no more than Opus. As a judge it already did as well: both stopped 36 of 36 false claims |
| Runs without a key | Require one | A reviewer sees saved AI answers, the records, conflicts and graph at no cost | |

## The page

| Choice | Considered | Why | Would change if |
|---|---|---|---|
| Open on a searchable list with the number of properties for each kind of problem | One drawing per building, as in the first version | That suited six buildings. Real buyers look through thousands | |
| Show results before any question | Start with an empty question box | A buyer does not know what to ask. Four questions cover building, debt, ownership and repairs | |
| Send 20 properties at a time | Send all 5,000 | One page of the list is about 7 KB | |
| A question may cover at most 25 properties | Answer for all of them | The answer would be a list of thousands of facts. The first screen filters better | Analysts ask for totals in words |
| Google's map without a key | The documented embed, which needs a key | A key in an embedded map can be read by every visitor. The address without one is not documented, so a link to Google Maps stands beside it | Google stops serving it. Then use a key limited to this website |
| Movement that shows what the app does, with a pause button | A still drawing | A scan passes over the buildings and names what it found. Readers who ask their system for less motion get a still page | |
| Short answers come from rules | The AI writes them | Free, instant and the same every time, and a test can check each one | |
| Choosing a use opens its explanation first | Go straight to the AI answer | With a paid model, a click should not cost money without saying so | |
| A question without a name is about the property on screen | Ask which one is meant | "What about its liens?" has one sensible meaning on this page. The answer says which property it used | |
| Everyday words on the page, the registry's words in the evidence | One wording for both | Buyers read the page. The AI and the checks need the exact terms | |

## Tried and dropped

- **A page built like an analyst's tool.** It opened with tables, codes and an empty question box. The first person to use it did not know what to type.

- **Word patterns as the claim checker.** They let false claims through and blocked true ones.
- **Control as a single majority link.** It missed control held through two stakes of 30%. Stakes are now added up.
- **Rejecting every PDF without the standard header.** Two real public PDFs and all new test layouts were refused.
