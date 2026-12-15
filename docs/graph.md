# Graph schema

The graph is built in memory at startup (`src/core/graph.ts`) and only read after that.

```mermaid
flowchart LR
  parcel -- OWNED_BY --> company
  company -- PARENT_OF --> company
  parcel -- ZONED_AS --> district
  district -- PERMITS --> use
  lien -- SECURED_BY --> parcel
  lien -- DEBTOR --> company
  lien -- DEBTOR --> name
  name -- ALIAS_OF or POSSIBLE_SAME_AS --> company
  document -- STATES --> claim
  claim -- ABOUT --> parcel
  claim -- STATES_ZONING --> district
  claim -- PROHIBITS --> use
```

| From | Edge | To | Holds |
|---|---|---|---|
| parcel | `OWNED_BY` | company | dates, deed, name as recorded |
| company | `PARENT_OF` | company | percent, dates |
| parcel | `ZONED_AS` | district | dates, ordinance |
| district | `PERMITS` | use | by right, conditional or prohibited, with dates |
| lien | `DEBTOR` | company or name | |
| lien | `SECURED_BY` | parcel | |
| name | `ALIAS_OF` / `POSSIBLE_SAME_AS` | company | |
| document | `STATES` | claim | |
| claim | `ABOUT` | parcel | |
| claim | `STATES_ZONING` / `PROHIBITS` | district / use | |

Nodes hold what the sources list without a relation: lot area, building area and existing use on a parcel, officers on a company, and title, issuer and parcel on a document. Two companies that list the same officer get no edge between them, because a shared name is a lead and not control. A claim is labeled with the first words of its quote.

A sentence the app could not interpret is a claim too, of the kind `unread`. It is linked to its document and parcel, never to a district or use.

Every edge names its source: a file, row and record, or a document, page and exact quote.

## Why a graph: the lien nobody disclosed

The owner of Parcel A says no affiliate has liens. Finding the $4.2 million mortgage takes four steps through three registries:

```mermaid
flowchart BT
  A[Parcel A] -- owned by --> T[Tannery Row Holdings LLC]
  T -- 100% --> L[Larkspur Capital Partners LP]
  G[Larkspur Industrial Group LLC] -- 80% --> L
  Q[Quayside Cold Storage LLC] -- 100% --> G
  M[Millrace Court LLC] -. 40%, not control .-> G
  F[Parcel F] -- owned by --> Q
  E[Parcel E] -- owned by --> M
  N[/LIEN-001<br>$4,200,000 mortgage/] -- debtor --> Q
  N -- secured by --> F
```

Parcels A and F are in one group, so the app shows the mortgage on Parcel A as an affiliate's debt and not as a lien on the parcel. Parcel E is only linked: 40% is not control.

The other planted loop is Parcel D, whose owner and its parent own each other:

```mermaid
flowchart LR
  S[Stonemill Ventures LLC] -- owns 60% --> P[Gantry Avenue Partners LLC]
  P -- owns 55% --> S
```

The app stops there and reports the loop instead of naming an ultimate owner.

## Choices

**Dates are on the edges.** A parcel keeps its old zoning next to its new one, so "what was it zoned in 2015" needs no second data model. An interval includes its first day and excludes its last, so two periods that meet never overlap.

**Document claims are nodes, not edges between facts.** If a disclosure's "Parcel B is MX-3" became a `ZONED_AS` edge, it would look like a registry record. As a claim node, it can disagree with the registry, and code can find that disagreement.

**A name that does not match exactly stays a name.** One judgment names "Harbour Point Holdings", which resembles two registered companies. It links to both by `POSSIBLE_SAME_AS`. The app shows it as a possible match and never counts it as either company's debt.

**Control is computed, not stored.** Control means more than 50%, adding up stakes held through controlled companies. The answer depends on the date, and circular ownership has to be reported, not followed forever.

## Why not a graph database

5,000 parcels and about 4,500 companies load into memory in about a second and a half, and a reviewer can run the project without Docker. The graph is filled only in `src/core/graph.ts` (`buildGraph` and `addDocuments`) and walked only in `src/core/queries.ts`. Retrieval calls typed functions from there and never touches the graph library, so a move to Neo4j or Postgres would replace those two files and make the functions that call them asynchronous. It becomes worthwhile when the data no longer fits in one process or several users edit it.
