import { useEffect, useState } from "react";

export type Loaded<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "failed"; message: string };

/**
 * Loads something identified by `key` and loads again when the key changes. A reply for an
 * earlier key is dropped. Pass null to load nothing yet. `load` must keep its identity.
 */
export function useLoaded<T>(key: string | null, load: (key: string) => Promise<T>): [Loaded<T>, retry: () => void] {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ id: string; loaded: Loaded<T> } | null>(null);
  const id = `${attempt} ${key}`;

  useEffect(() => {
    if (key === null) return;
    let current = true;
    const finish = (loaded: Loaded<T>) => { if (current) setResult({ id, loaded }); };
    load(key).then(
      (value) => finish({ state: "ready", value }),
      (error: unknown) => finish({ state: "failed", message: messageOf(error) }),
    );
    return () => { current = false; };
  }, [id, key, load]);

  return [result?.id === id ? result.loaded : { state: "loading" }, () => setAttempt((n) => n + 1)];
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");
