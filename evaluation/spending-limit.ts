// Counts what each request cost and refuses new ones once a limit is reached. Reads the cost OpenRouter reports.

/** Counted for a request whose cost is unknown, such as one that timed out. About the most one request to the default model can cost. */
const UNKNOWN_COST = 0.4;

export interface Spending { usd: number; requests: number; inputTokens: number; outputTokens: number; seconds: number[]; reached: boolean }

interface Usage { cost?: number; input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }

function usageIn(text: string): Usage | undefined {
  try {
    return (JSON.parse(text) as { usage?: Usage }).usage;
  } catch {
    return undefined;
  }
}

export function limitSpending(maxUsd: number, send: typeof fetch = fetch): { fetch: typeof fetch; spending: Spending } {
  const spending: Spending = { usd: 0, requests: 0, inputTokens: 0, outputTokens: 0, seconds: [], reached: false };
  const count = (usd: number) => {
    spending.usd += usd;
    spending.reached = spending.usd >= maxUsd;
  };
  const limited: typeof fetch = async (url, init) => {
    // A status the SDK does not retry. Nothing is sent.
    if (spending.reached) return Response.json({ error: { type: "billing_error", message: "spending limit reached" } }, { status: 402 });
    const started = Date.now();
    spending.requests++;
    let response: Response;
    let text: string;
    try {
      response = await send(url, init);
      text = await response.text();
    } catch (error) {
      count(UNKNOWN_COST);
      throw error;
    }
    spending.seconds.push((Date.now() - started) / 1000);
    if (response.ok) {
      const usage = usageIn(text);
      count(usage?.cost ?? UNKNOWN_COST);
      spending.inputTokens += (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0);
      spending.outputTokens += usage?.output_tokens ?? 0;
    }
    return new Response(text, { status: response.status, headers: response.headers });
  };
  return { spending, fetch: limited };
}
