import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Embedder {
  /** Names the model and its precision. Vectors from different models cannot be compared. */
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}

const modelName = "Xenova/all-MiniLM-L6-v2";
/** Kept under node_modules, which git ignores. On Vercel only the folder for temporary files can be written to. */
const defaultCacheDir = process.env.VERCEL ? join(tmpdir(), "transformers") : join(process.cwd(), "node_modules", ".cache", "transformers");

/** Runs on this machine. The first call downloads the model (about 23 MB), later calls work offline. */
export function createLocalEmbedder(cacheDir = defaultCacheDir): Embedder {
  async function load() {
    const { env, pipeline } = await import("@huggingface/transformers");
    env.cacheDir = cacheDir;
    return pipeline("feature-extraction", modelName, { dtype: "q8" });
  }
  let loading: ReturnType<typeof load> | null = null;
  return {
    model: `${modelName}@q8`,
    async embed(texts) {
      loading ??= load();
      // A failed download is forgotten, so the next question can try again.
      const extract = await loading.catch((error: unknown) => {
        loading = null;
        throw error;
      });
      const output = await extract(texts, { pooling: "mean", normalize: true });
      return output.tolist() as number[][];
    },
  };
}
