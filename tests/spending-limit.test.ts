import { describe, expect, it } from "vitest";
import { limitSpending } from "../evaluation/spending-limit.ts";

const reply = (cost?: number) => Response.json({ usage: { cost, input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 2 } });

describe("spending limit", () => {
  it("sends nothing more once the limit is reached", async () => {
    let sent = 0;
    const { fetch, spending } = limitSpending(0.1, async () => { sent++; return reply(0.06); });
    expect([(await fetch("x")).status, (await fetch("x")).status, (await fetch("x")).status]).toEqual([200, 200, 402]);
    expect(sent).toBe(2);
    expect(spending).toMatchObject({ usd: 0.12, requests: 2, inputTokens: 30, outputTokens: 4, reached: true });
  });

  it("passes the reply on unchanged", async () => {
    const { fetch } = limitSpending(1, async () => reply(0.01));
    expect(await (await fetch("x")).json()).toMatchObject({ usage: { cost: 0.01 } });
  });

  it("counts a timeout and a reply without a cost as expensive, and an error reply as free", async () => {
    const lost = limitSpending(0.3, async () => { throw new Error("timeout"); });
    await expect(lost.fetch("x")).rejects.toThrow("timeout");
    expect(lost.spending.reached).toBe(true);
    const silent = limitSpending(0.3, async () => reply());
    await silent.fetch("x");
    expect(silent.spending.reached).toBe(true);
    const refused = limitSpending(0.3, async () => Response.json({}, { status: 429 }));
    await refused.fetch("x");
    expect(refused.spending.usd).toBe(0);
  });
});
