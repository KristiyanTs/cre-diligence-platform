import { join } from "node:path";
import { createLocalEmbedder } from "../src/retrieval/embedder.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import type { LanguageModel } from "../src/llm/language-model.ts";
import type { QueryResponse } from "../src/server/contract.ts";

/** One question in, the full response out: what the API returns for the same question. */
export type Pipeline = (question: string, asOf: string) => Promise<QueryResponse>;

/** Evaluation runs the same code as the app, with the model passed in. */
export async function createPipeline(model: LanguageModel | null): Promise<Pipeline> {
  const workbench = await createWorkbench({ dataDir: join(import.meta.dirname, "..", "data"), model, embedder: createLocalEmbedder() });
  return (question, asOf) => workbench.ask(question, { asOf });
}
