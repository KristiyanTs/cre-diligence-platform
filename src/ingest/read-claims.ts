import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { DocumentClaim, SourceDocument } from "../core/documents.ts";
import { uses, type Issue } from "../core/registry.ts";
import { documentKind } from "./document-kind.ts";
import { extractWithRules } from "./extract-with-rules.ts";
import { unreadStatements } from "./unread-statements.ts";

// Decides which claims the graph gets, and reports every parcel document that yields less than its kind should.

const text = z.string().min(1);
const common = { id: text, docId: text, page: z.int().positive(), parcelId: text, quote: text, method: z.enum(["rule", "llm"]) };
const claimsFile = z.array(z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("zoning"), district: text }),
  z.object({ ...common, kind: z.literal("finding"), summary: text }),
  z.object({ ...common, kind: z.literal("mitigation"), summary: text, status: z.enum(["outstanding", "completed", "unknown"]) }),
  z.object({ ...common, kind: z.literal("covenant"), instrumentRef: text, prohibitedUses: z.array(z.enum(uses)) }),
  z.object({ ...common, kind: z.literal("owner_statement"), summary: text }),
]));

const issue = (recordId: string | null, message: string): Issue => ({ file: "documents", row: 0, recordId, message });

/** What a document of this kind must state to be of use. Null when nothing is missing. */
function shortfall(document: SourceDocument, claims: DocumentClaim[]): string | null {
  const found = new Set(claims.filter((c) => c.docId === document.docId).map((c) => c.kind));
  const kind = documentKind(document);
  if (kind === "zoning" && !found.has("zoning")) return "no zoning district could be read from this disclosure, so it was not compared with the zoning registry";
  if (kind === "inspection" && !found.has("finding") && !found.has("mitigation")) return "no finding or required work could be read from this report";
  return found.size === 0 ? "no statement could be read from this document" : null;
}

/**
 * Claims a model extracted earlier (scripts/extract-claims.ts) if the file exists, otherwise rules.
 * Rules also cover every parcel document the file does not mention, such as one added after it was written.
 */
export function readClaims(path: string, documents: SourceDocument[]): { claims: DocumentClaim[]; issues: Issue[] } {
  const issues: Issue[] = [];
  let claims: DocumentClaim[] = [];
  if (existsSync(path)) {
    let isValid = true;
    try {
      claims = claimsFile.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch (error) {
      isValid = false;
      const reason = error instanceof z.ZodError ? z.prettifyError(error) : String(error);
      issues.push(issue(null, `model-claims.json is not valid, so every document was read by fixed rules instead: ${reason}`));
    }
    const covered = new Set(claims.map((c) => c.docId));
    const absent = documents.filter((d) => d.parcelId !== null && !covered.has(d.docId));
    if (isValid) {
      issues.push(...absent.map((d) => issue(d.docId, `${d.docId}: not in model-claims.json, so it was read by fixed rules instead. Run scripts/extract-claims.ts again`)));
    }
    claims = [...claims, ...extractWithRules(absent)];
  } else {
    claims = extractWithRules(documents);
  }
  for (const document of documents.filter((d) => d.parcelId !== null)) {
    const problem = shortfall(document, claims);
    if (problem) issues.push(issue(document.docId, `${document.docId}: ${problem}. Read the document itself`));
  }
  return { claims: [...claims, ...unreadStatements(documents, claims)], issues };
}
