import { basename, join } from "node:path";
import { addDocuments, buildGraph, nodeId, type BuiltGraph } from "../core/graph.ts";
import { readExtraRegistryFiles, readRegistryFiles } from "../core/load-registries.ts";
import { connectedTo, isOnRecord, linkedCompanies, parcelsOnRecord, parcelsOwnedBy, QueryInputError, subgraph } from "../core/queries.ts";
import { mergeRegistries, parseRegistries, recordsAfter, type Issue } from "../core/registry.ts";
import { chunkDocuments } from "../ingest/chunk-documents.ts";
import { extractWithRules } from "../ingest/extract-with-rules.ts";
import { loadDocuments, loadTextDocuments } from "../ingest/load-documents.ts";
import { readClaims } from "../ingest/read-claims.ts";
import { unreadStatements } from "../ingest/unread-statements.ts";
import { totalOwed } from "../components/property-wording.ts";
import { debtName } from "../core/everyday-words.ts";
import type { LanguageModel } from "../llm/language-model.ts";
import type { Embedder } from "../retrieval/embedder.ts";
import { aboutProperty } from "../retrieval/about-property.ts";
import { withPortfolio } from "../retrieval/portfolio-search.ts";
import { propertySummary } from "../retrieval/property-summary.ts";
import { retrieve } from "../retrieval/retrieve.ts";
import { parcelRisks, risksNotShown } from "../retrieval/risks.ts";
import { createSearchIndex } from "../retrieval/search.ts";
import { readVectorCache } from "../retrieval/vector-cache.ts";
import { synthesize } from "../synthesis/synthesize.ts";
import type { AnswerMode, EvidencePack, GraphView, PropertyDetail, PropertySummary, QueryResponse, Workbench } from "./contract.ts";
import { createPropertyList, propertyRow } from "./property-list.ts";

/** The date of the registry extract in `data/`. "Today" in every answer. */
export const REGISTRY_DATE = "2026-12-01";

export interface WorkbenchOptions {
  dataDir: string;
  /** A folder with the records of more properties, laid out like `registries` plus documents.jsonl. Its name appears in their sources. */
  portfolioDir?: string | null;
  /** Null answers with the evidence alone. */
  model: LanguageModel | null;
  /** What `model` is, for the status display. */
  mode?: { kind: AnswerMode["kind"]; model: string | null };
  /** Null searches by keyword only. */
  embedder: Embedder | null;
}

/** The records behind the evidence, and whatever the question names. */
function graphFor(built: BuiltGraph, pack: EvidencePack): GraphView {
  return subgraph(built, {
    nodes: [...pack.entities.map((e) => nodeId(e.type, e.id)), ...pack.facts.flatMap((f) => f.evidence.nodes)],
    edges: [...new Set(pack.facts.flatMap((f) => f.evidence.edges))],
  });
}

/** Whoever controls the owner, or the owner itself. Null when the records do not name one owner. */
const headOf = ({ owners: [owner, ...others] }: PropertySummary) =>
  (!owner || others.length > 0 ? null : owner.control.top ?? { companyId: owner.companyId, name: owner.name });

/** Loads everything once. After this, `ask` and the pages of single properties do the work. */
export async function createWorkbench({ dataDir, portfolioDir = null, model, mode, embedder }: WorkbenchOptions): Promise<Workbench> {
  const main = parseRegistries(readRegistryFiles(join(dataDir, "registries")));
  const registries = portfolioDir ? mergeRegistries(main, parseRegistries(readExtraRegistryFiles(portfolioDir), basename(portfolioDir))) : main;
  const built = buildGraph(registries);
  const { documents, issues } = await loadDocuments(join(dataDir, "documents"), main.parcels.map((p) => ({ id: p.parcel_id, address: p.address })));
  const read = readClaims(join(dataDir, "model-claims.json"), documents);
  const added = portfolioDir ? loadTextDocuments(join(portfolioDir, "documents.jsonl"), documents.map((d) => d.docId)) : { documents: [], issues: [] };
  const allDocuments = [...documents, ...added.documents];
  const tooNew = allDocuments.filter((d) => d.issuedOn > REGISTRY_DATE).map((d): Issue => ({
    file: "documents", row: 0, recordId: d.docId,
    message: `${d.docId}: issued on ${d.issuedOn}, after the registry extract of ${REGISTRY_DATE}, so it was not compared with the registries`,
  }));
  built.issues.push(...recordsAfter(registries, REGISTRY_DATE), ...issues, ...read.issues, ...added.issues, ...tooNew);
  const addedClaims = extractWithRules(added.documents);
  // The graph rejects and reports any claim whose quote is not on its page.
  addDocuments(built, allDocuments, [...read.claims, ...addedClaims, ...unreadStatements(added.documents, addedClaims)]);
  const chunks = chunkDocuments(documents);
  const search = { documents, chunks, embedder, cache: readVectorCache(join(dataDir, "chunk-vectors.json")) };
  const index = withPortfolio(await createSearchIndex(search), search, added.documents);

  const parcelIds = parcelsOnRecord(built).map((p) => p.id);
  const summaryOf = (id: string) => propertySummary(built, id, REGISTRY_DATE, index);
  // A line of the list needs no passages, and each full summary is made again when its page is opened.
  const list = createPropertyList(parcelIds.map((id) => propertyRow(propertySummary(built, id, REGISTRY_DATE, { passagesOf: () => [] }))));
  const locations = new Map(registries.parcels.map(({ parcel_id, latitude, longitude }) => [parcel_id, latitude !== null && longitude !== null ? { latitude, longitude } : null]));

  function groupOf(summary: PropertySummary): PropertyDetail["group"] {
    const head = headOf(summary);
    if (!head) return null;
    const companies = [...linkedCompanies(built, summary.owners[0]!.companyId, REGISTRY_DATE)];
    const properties = parcelsOwnedBy(built, companies, [REGISTRY_DATE]).map(summaryOf).filter((p) => headOf(p)?.companyId === head.companyId);
    if (properties.length < 2) return null;
    return { head, properties: properties.map((p) => {
      const debts = p.debts.filter((d) => d.active && d.on === "property");
      const { companyId, name } = p.owners[0]!;
      return { id: p.parcel.id, address: p.parcel.address, owner: { companyId, name }, owed: totalOwed(p), debtText: debts.length === 1 ? debtName(debts[0]!.lienType) : debts.length > 1 ? "owed" : null };
    }) };
  }

  return {
    graph: built.graph,
    documents: new Map(allDocuments.map((d) => [d.docId, d])),
    status: () => ({
      mode: mode?.kind ?? "no_model", model: mode?.model ?? null, search: index.mode, asOf: REGISTRY_DATE, issues: built.issues,
      counts: {
        parcels: registries.parcels.length, companies: registries.companies.length, liens: registries.liens.length,
        documents: allDocuments.length, chunks: chunks.length,
      },
    }),
    risks: () => parcelIds.map((id) => parcelRisks(built, id, REGISTRY_DATE)),
    list: list.find,
    property(id) {
      if (!isOnRecord(built, "parcel", id)) return null;
      const summary = summaryOf(id);
      return { summary, location: locations.get(id) ?? null, group: groupOf(summary), debts: list.debts };
    },
    connected: (id) => (isOnRecord(built, "parcel", id) ? subgraph(built, connectedTo(built, id)) : null),
    async ask(typed, { asOf, parcelId, cancelled } = {}): Promise<QueryResponse> {
      if (parcelId !== undefined && !isOnRecord(built, "parcel", parcelId)) throw new QueryInputError(`Unknown parcel: ${parcelId}`);
      const { question, parcel: askedAbout } = parcelId ? aboutProperty(built, typed, parcelId) : { question: typed, parcel: null };
      const result = await retrieve({ question, registryDate: REGISTRY_DATE, chosenDate: asOf }, { built, documents: allDocuments, index });
      const { pack } = result;
      const graph = graphFor(built, pack);
      const alsoOnRecord = risksNotShown(built, pack, REGISTRY_DATE);
      if (result.kind === "stopped") {
        return {
          status: result.status, mode: null, summary: result.message, claims: [], removedClaims: [],
          missing: pack.missing, error: null, pack, graph, alsoOnRecord, askedAbout, asksUse: null,
        };
      }
      return { ...await synthesize(pack, model, cancelled), pack, graph, alsoOnRecord, askedAbout, asksUse: result.asksUse };
    },
  };
}
