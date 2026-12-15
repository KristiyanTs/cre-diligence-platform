// Extracts document claims with a live model and writes data/model-claims.json, which the app then
// uses instead of its rules. Needs credentials and costs money: node scripts/extract-claims.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { extractWithModel } from "../src/ingest/extract-with-model.ts";
import { loadDocuments } from "../src/ingest/load-documents.ts";
import { createAnthropicModel } from "../src/llm/anthropic-model.ts";

const dataDir = join(import.meta.dirname, "..", "data");
const { documents, issues: loading } = await loadDocuments(join(dataDir, "documents"));
const { claims, issues } = await extractWithModel(documents, createAnthropicModel());
const problems = [...loading, ...issues];
for (const { recordId, message } of problems) console.error(`${recordId ?? "documents"}: ${message}`);
// Documents without any claim here are read by fixed rules, and the app says so.
if (claims.length === 0) throw new Error("Nothing was written, because no claim was extracted.");
if (problems.length > 0) console.error("Check these by hand. Everything else was written.");
writeFileSync(join(dataDir, "model-claims.json"), `${JSON.stringify(claims, null, 2)}\n`);
console.log(`${claims.length} claims from ${documents.length} documents`);
