import { getWorkbench } from "../../server/workbench.ts";
import type { Workbench } from "../../server/contract.ts";

/** Every error reply has this shape. `error` is written for the analyst to read. */
export interface ApiError { error: string }

export const fail = (status: number, error: string) => Response.json({ error } satisfies ApiError, { status });

/** Runs a route. Unexpected errors are logged on the server and never described to the browser. */
export async function withWorkbench(handle: (workbench: Workbench) => Response | Promise<Response>): Promise<Response> {
  try {
    return await handle(await getWorkbench());
  } catch (error) {
    console.error("API request failed", error);
    return fail(500, "Something went wrong on the server. Nothing was answered. Please try again.");
  }
}

/**
 * Reads the body up to `maxBytes`, or returns null when it is longer. Nothing past the limit is
 * kept, with or without a Content-Length header, so a huge body cannot fill the memory.
 */
export async function readText(request: Request, maxBytes: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
