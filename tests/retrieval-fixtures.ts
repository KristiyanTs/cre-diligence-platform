import type { Chunk, DocumentClaim, SourceDocument } from "../src/core/documents.ts";
import { addDocuments, type BuiltGraph } from "../src/core/graph.ts";
import type { Embedder } from "../src/retrieval/embedder.ts";
import { build, seedFiles } from "./helpers.ts";

// Short documents written for these tests. They do not copy the seed PDFs, which may change.

const document = (docId: string, title: string, issuedOn: string, parcelId: string | null, ...pages: string[]): SourceDocument =>
  ({ docId, title, issuer: "Test Issuer", issuedOn, parcelId, pages: pages.map((text, i) => ({ page: i + 1, text })) });

export const documents: SourceDocument[] = [
  document("insp-A-2017", "Property Inspection Report", "2017-09-12", "PE-1001", "A visual check only. No mitigation is recommended."),
  document("insp-A-2026", "Property Inspection Report", "2026-08-19", "PE-1001",
    "Solvent vapor was detected in three of four soil gas probes.", "A vapor barrier must be installed before residential occupancy."),
  document("zoning-A", "Municipal Zoning Disclosure", "2026-09-30", "PE-1001",
    "The parcel is in the LI-1 district.", "The owner states that no liens are recorded against the owner or any affiliated company."),
  document("zoning-B", "Municipal Zoning Disclosure", "2026-07-14", "PE-1002", "The parcel is in the MX-3 Mixed Use district."),
  document("insp-B", "Property Inspection Report", "2026-04-22", "PE-1002", "Asbestos was confirmed in second-floor vinyl tile."),
  document("insp-D", "Property Inspection Report", "2026-06-03", "PE-1004", "A buried steel tank was found near the north fence."),
  document("zoning-F", "Municipal Zoning Disclosure", "2026-05-11", "PE-1006", "Covenant COV-1 prohibits residential use of the parcel."),
  document("insp-F", "Property Inspection Report", "2025-03-27", "PE-1006", "The soil cap was completed and passed inspection."),
  document("ordinance", "Ordinance Extract", "2020-01-01", null, "A conditional use needs a hearing before the planning board."),
];

/** One chunk per page. */
export const chunks: Chunk[] = documents.flatMap((d) => d.pages.map(({ page, text }) => ({
  id: `${d.docId}:${page}`, docId: d.docId, parcelId: d.parcelId, page, start: 0, end: text.length, heading: "", text,
})));

const claim = { page: 1, method: "rule" as const };
export const claims: DocumentClaim[] = [
  { ...claim, id: "A-zoning", docId: "zoning-A", parcelId: "PE-1001", quote: "The parcel is in the LI-1 district.", kind: "zoning", district: "LI-1" },
  { ...claim, id: "A-owner", docId: "zoning-A", page: 2, parcelId: "PE-1001", kind: "owner_statement", summary: "No liens",
    quote: "The owner states that no liens are recorded against the owner or any affiliated company." },
  { ...claim, id: "A-barrier", docId: "insp-A-2026", page: 2, parcelId: "PE-1001", kind: "mitigation", summary: "Vapor barrier", status: "outstanding",
    quote: "A vapor barrier must be installed before residential occupancy." },
  { ...claim, id: "B-zoning", docId: "zoning-B", parcelId: "PE-1002", quote: "The parcel is in the MX-3 Mixed Use district.", kind: "zoning", district: "MX-3" },
  { ...claim, id: "D-tank", docId: "insp-D", parcelId: "PE-1004", quote: "A buried steel tank was found near the north fence.", kind: "finding", summary: "Tank" },
  { ...claim, id: "F-covenant", docId: "zoning-F", parcelId: "PE-1006", quote: "Covenant COV-1 prohibits residential use of the parcel.",
    kind: "covenant", instrumentRef: "COV-1", prohibitedUses: ["multifamily_residential"] },
];

export function withDocuments(built: BuiltGraph, extraDocuments: SourceDocument[] = documents, extraClaims: DocumentClaim[] = claims): BuiltGraph {
  addDocuments(built, extraDocuments, extraClaims);
  return built;
}
export const seedWithDocuments = () => withDocuments(build(seedFiles()));

/** Each number counts words on one subject, so texts on the same subject are close whatever the wording. */
const subjects = [/vapor|fumes|probe|solvent/gi, /tank|steel|buried|container/gi, /asbestos|tile|fib(er|re)/gi, /district|zon/gi, /owner|lien|debt/gi, /cap|covenant/gi];
const subjectVector = (text: string) => [...subjects.map((words) => text.match(words)?.length ?? 0), 0.01];

export function fakeEmbedder(): Embedder & { embedded: string[] } {
  const embedded: string[] = [];
  return {
    model: "fake", embedded,
    async embed(texts) {
      embedded.push(...texts);
      return texts.map(subjectVector);
    },
  };
}
