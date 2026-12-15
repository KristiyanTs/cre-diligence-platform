# How it works

This follows one question from the brief through the app:

> Does Parcel A's historical zoning classification permit mixed-use development given the environmental mitigation requirements noted in recent inspection logs?

It needs two registries and a 2026 inspection report, and the plain reading of each gives the wrong answer on its own.

## What the records say

Mixed use means homes above ground-floor commercial space. Parcel A's zoning, and what it allowed:

```mermaid
gantt
  dateFormat YYYY-MM-DD
  axisFormat %Y
  tickInterval 48month
  title Mixed use on Parcel A
  section Zoned CG-2
  Needs approval :2004-03-01, 2012-01-01
  Allowed by right :done, 2012-01-01, 2019-07-01
  section Zoned LI-1
  Prohibited :crit, 2019-07-01, 2026-12-01
```

So the historical zoning did permit it, and today's does not. Separately, the August 2026 inspection report requires a vapor barrier and a venting system before anyone lives there, and says neither had been installed. A 2017 report says no mitigation is needed. It was a visual inspection, and the 2026 sampling supersedes it.

## From question to answer

```mermaid
sequenceDiagram
  actor Analyst
  participant App as Router and retrieval
  participant Graph
  participant Search
  participant Writer as AI writer
  participant Checks as Code checks
  participant Judge as AI judge
  Analyst->>App: Question and date
  App->>App: Find parcels, uses, dates and topics
  alt Parcel unknown or question unclear
    App-->>Analyst: Stops and says what is missing. No AI call
  end
  App->>Graph: Zoning by period, use rules, liens, owner
  Graph-->>App: Facts with their records
  App->>Graph: Statements taken from documents
  Graph-->>App: Passages that contain them
  App->>Search: The question, limited to the parcel
  Search-->>App: More passages
  App->>Writer: Facts, passages, conflicts and gaps
  Writer->>Checks: Claims with citations
  Checks->>Judge: Claims whose citations, quotes and values match
  Judge-->>Checks: Supported or not
  opt A claim failed
    Checks->>Writer: The reasons, once
    Writer->>Checks: Corrected claims, checked and judged again
  end
  Checks-->>Analyst: Key records, conflicts, supported claims, withheld claims
```

The router picks the sources:

| Question is about | Sources | Example |
|---|---|---|
| Owners, control, liens, zoning | Graph | Who ultimately controls the owner of Parcel F? |
| Conditions, findings, statements | Documents | What environmental work does Parcel B need? |
| Development, or both of the above | Both | The question on this page |
| Nothing the app can identify | None. It asks for detail | Is it zoned for retail? |

## What stops a wrong answer

```mermaid
flowchart TD
  D[Claim written by the AI] --> A{Cites evidence<br>found for this question?}
  A -- no --> X[Withheld, with the reason]
  A -- yes --> B{Quote is on the page,<br>word for word?}
  B -- no --> X
  B -- yes --> C{Dates, amounts and codes<br>are in the cited evidence?}
  C -- no --> X
  C -- yes --> J{Second AI call:<br>does the evidence support it?}
  J -- no or unclear --> X
  J -- yes --> S[Shown with its citations]
  K[Liens, permissions, covenants,<br>unfinished work, conflicts] -- straight from the records --> S
```

A false claim that uses correct values, such as "LIEN-006 has been paid off", passes every code check. Only the judge can stop it. That is why the lien record itself is always shown beside the AI's text.

## Reading documents

```mermaid
flowchart TD
  P[PDF] --> H{Standard page header?}
  H -- yes --> L[Title, issuer, date and parcel from the header]
  H -- no --> F{One clear date on page 1?}
  F -- no --> R[Not loaded. Reported]
  F -- yes --> G[Details read from the text.<br>Analyst is asked to confirm]
  L --> S[Each sentence]
  G --> S
  S --> U{Matches a known wording?}
  U -- yes --> T[Statement with its exact quote.<br>Compared with the registries]
  U -- no --> W{About a restriction, zoning,<br>a lien or required work?}
  W -- yes --> N[Shown as 'Not interpreted',<br>in the document's own words]
  W -- no --> I[Searchable only]
```

If page 1 names two parcels, the document is linked to neither. It stays searchable and the app says so. A sentence shown as "Not interpreted" never counts as a ban or a conflict, because the app does not know what it means.

**Test on unfamiliar documents.** Both pairs are PDFs written for this test, in layouts the seed data does not use.

| PDFs | Important sentences | Surfaced before | Surfaced now |
|---|---|---|---|
| Phase I assessment and zoning letter | 10 | 0 | 8 |
| Land-use letter and condition survey | 9 | not tested | 6 |

The first pair was known while the feature was built. The second was written afterwards and run once, and one miss was fixed because of it, so the 6 is the result before that fix. "Surfaced" mostly means shown for a person to read: the app interpreted one of the 14 sentences itself. What still gets lost are findings without a warning word, such as "Load-bearing timber posts on the second floor show advanced decay."

## Without being asked

A question only finds what it is about. At startup the app checks every parcel in the same way. The first screen counts the problems and lists the properties with the most serious one first. The page of a property gives four short answers, and each answer to a question lists what it left out.

![Matrix of risk types found on each of the six parcels](charts/risks-by-parcel.svg)

Fixed rules in `src/components/property-wording.ts` write the short answers, so the same records always give the same words. They follow three limits:

- "Allowed" means the zoning rules allow it, unless a recorded ban says otherwise.
- "No" and "None found" need complete records. If a record is missing or unreadable, the answer is "We can't tell".
- When two sources disagree, both are shown and neither is chosen.

A plain question such as "Can I build apartments here?" gets its headline from the same rules. Every word must fit a known form, because "Is it safe to renovate the offices?" also names a use, and "Allowed" would be a dangerous answer to it. Otherwise the AI's own first sentence opens the page, and says that AI wrote it.

![An answer about 40 Harbor Street: the headline says it is not clear yet, then shows what each source says](overview.png)
