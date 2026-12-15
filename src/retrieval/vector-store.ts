export interface Hit { id: string; score: number }

/** Small enough to swap for LanceDB or Chroma if the documents outgrow memory. */
export interface VectorStore {
  add(id: string, vector: number[]): void;
  /** Closest first. `accept` filters before ranking, so a filter never shortens the result. */
  search(vector: number[], limit: number, accept: (id: string) => boolean): Hit[];
}

function unitVector(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  if (!Number.isFinite(length) || length === 0) throw new Error("Cannot compare an empty or invalid vector");
  return vector.map((value) => value / length);
}

/** Compares with every vector. Exact, and fast enough for thousands of chunks. */
export function createMemoryVectorStore(): VectorStore {
  const vectors = new Map<string, number[]>();
  let size: number | null = null;
  function check(vector: number[]) {
    size ??= vector.length;
    if (vector.length !== size) throw new Error(`Vector has ${vector.length} numbers, expected ${size}`);
    return unitVector(vector);
  }
  return {
    add(id, vector) { vectors.set(id, check(vector)); },
    search(vector, limit, accept) {
      const query = check(vector);
      return [...vectors].filter(([id]) => accept(id))
        .map(([id, v]) => ({ id, score: v.reduce((sum, value, i) => sum + value * query[i]!, 0) }))
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, limit);
    },
  };
}
