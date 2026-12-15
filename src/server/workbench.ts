import { join } from "node:path";
import { readRecordings } from "../llm/recorded-model.ts";
import { createLocalEmbedder } from "../retrieval/embedder.ts";
import { chooseModel } from "./choose-model.ts";
import type { Workbench } from "./contract.ts";
import { createWorkbench } from "./create-workbench.ts";

let workbench: Promise<Workbench> | undefined;

async function load(): Promise<Workbench> {
  const recordings = readRecordings(join(process.cwd(), "evaluation", "recordings.json"));
  return createWorkbench({ dataDir: join(process.cwd(), "data"), portfolioDir: join(process.cwd(), "data", "portfolio"), embedder: createLocalEmbedder(), ...chooseModel(process.env, recordings) });
}

/** One workbench per server process. A failed start is forgotten, so the next request tries again. */
export function getWorkbench(): Promise<Workbench> {
  workbench ??= load().catch((error: unknown) => {
    workbench = undefined;
    throw error;
  });
  return workbench;
}
