import Anthropic from "@anthropic-ai/sdk";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AnthropicModel, createAnthropicModel, DEFAULT_MODEL, modelName } from "../src/llm/anthropic-model.ts";
import type { ModelRequest } from "../src/llm/language-model.ts";
import { readRecordings, RecordedModel, RecordingModel, SavedFirstModel, writeRecordings, type Recordings } from "../src/llm/recorded-model.ts";
import { ScriptedModel } from "./synthesis-fixtures.ts";

const request: ModelRequest<{ answer: string }> =
  { promptId: "test-v1", system: "Answer.", user: "Who owns it?", schema: z.object({ answer: z.string() }) };

/** The real SDK with a fake network, so its own error classes and retries are what is tested. */
function withNetwork(respond: () => Response | Promise<Response>) {
  const bodies: Record<string, unknown>[] = [];
  const client = new Anthropic({
    apiKey: "not-a-real-key",
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return respond();
    },
  });
  return { model: new AnthropicModel(client), bodies };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "retry-after-ms": "1" } });
const message = (stop_reason: string, text: string) => json({
  id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason, stop_sequence: null,
  content: text ? [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text }] : [], usage: { input_tokens: 1, output_tokens: 1 },
});
const apiError = (status: number, type: string) => () => json({ type: "error", error: { type, message: "details" } }, status);

describe("AnthropicModel", () => {
  it("returns the parsed answer and the model that wrote it", async () => {
    const { model, bodies } = withNetwork(() => message("end_turn", '{"answer":"Larkspur"}'));
    expect(await model.generate(request)).toEqual({ ok: true, value: { answer: "Larkspur" }, mode: { kind: "live", model: "claude-opus-5-5" } });
    expect(bodies[0]).toMatchObject({
      model: "claude-opus-5-5", system: "Answer.", messages: [{ role: "user", content: "Who owns it?" }],
      thinking: { type: "adaptive" }, output_config: { effort: "high", format: { type: "json_schema" } },
    });
    expect(Object.keys(bodies[0]!).sort()).toEqual(["max_tokens", "messages", "model", "output_config", "system", "thinking"]);
  });

  it.each<[string, () => Response, string]>([
    ["a refusal", () => message("refusal", ""), "refusal"],
    ["a refusal after valid output", () => message("refusal", '{"answer":"x"}'), "refusal"],
    ["cut-off output", () => message("max_tokens", '{"answer":"Lark'), "truncated"],
    ["cut-off output that still parses", () => message("max_tokens", '{"answer":"Lark"}'), "truncated"],
    ["text that is not JSON", () => message("end_turn", "Larkspur owns it."), "invalid_output"],
    ["JSON of the wrong shape", () => message("end_turn", '{"owner":"Larkspur"}'), "invalid_output"],
    ["no text at all", () => message("end_turn", ""), "invalid_output"],
    ["a bad key", apiError(401, "authentication_error"), "auth"],
    ["a key without access", apiError(403, "permission_error"), "auth"],
    ["no credit", apiError(402, "billing_error"), "unavailable"],
    ["a refusal sent as an error", () => json({ type: "error", error: { type: "permission_error", message: "details", error_type: "refusal" } }, 403), "refusal"],
    ["a rejected request", apiError(400, "invalid_request_error"), "unavailable"],
  ])("reports %s", async (_name, respond, reason) => {
    const { model, bodies } = withNetwork(respond);
    expect(await model.generate(request)).toMatchObject({ ok: false, failure: { reason } });
    expect(bodies).toHaveLength(1);
  });

  it.each<[string, () => Response, string]>([
    ["a rate limit", apiError(429, "rate_limit_error"), "rate_limited"],
    ["an overloaded service", apiError(529, "overloaded_error"), "unavailable"],
    ["a gateway timeout", apiError(504, "timeout_error"), "timeout"],
  ])("reports %s after the SDK's one retry", async (_name, respond, reason) => {
    const { model, bodies } = withNetwork(respond);
    expect(await model.generate(request)).toMatchObject({ ok: false, failure: { reason } });
    expect(bodies).toHaveLength(2);
  });

  it.each<[string, Error, string]>([
    ["a timeout", new Anthropic.APIConnectionTimeoutError(), "timeout"],
    ["a lost connection", new Anthropic.APIConnectionError({ message: "reset" }), "unavailable"],
    ["missing credentials", new Anthropic.CredentialsError("none"), "auth"],
  ])("reports %s", async (_name, error, reason) => {
    const client = new Anthropic({ apiKey: "not-a-real-key" });
    client.messages.create = () => { throw error; };
    expect(await new AnthropicModel(client).generate(request)).toMatchObject({ ok: false, failure: { reason } });
  });

  it("thinks less when the request says so", async () => {
    const { model, bodies } = withNetwork(() => message("end_turn", '{"answer":"x"}'));
    await model.generate({ ...request, effort: "medium" });
    expect(bodies[0]).toMatchObject({ output_config: { effort: "medium" } });
  });

  it("stops a running call at the caller's limit and reports a timeout", async () => {
    const client = new Anthropic({
      apiKey: "not-a-real-key",
      fetch: (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
    });
    const reply = await new AnthropicModel(client).generate(request, AbortSignal.timeout(20));
    expect(reply).toMatchObject({ ok: false, failure: { reason: "timeout" } });
  });

  it("does not hide a bug as a model failure", async () => {
    const client = new Anthropic({ apiKey: "not-a-real-key" });
    client.messages.create = () => { throw new TypeError("bug"); };
    await expect(new AnthropicModel(client).generate(request)).rejects.toThrow("bug");
  });

  it("sends OpenRouter its own key and model name, and keeps the usual name for recordings", async () => {
    const sent: { url: string; headers: Headers; body: Record<string, unknown> }[] = [];
    const env = { NODE_ENV: "test", OPENROUTER_API_KEY: "router-key", ANTHROPIC_API_KEY: "anthropic-key" } as const;
    const model = createAnthropicModel(env, async (url, init) => {
      sent.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return message("end_turn", '{"answer":"x"}');
    });
    expect(await model.generate(request)).toMatchObject({ ok: true });
    expect(model.model).toBe("claude-opus-5-5");
    expect(sent[0]!.url).toBe("https://openrouter.ai/api/v1/messages");
    expect(sent[0]!.headers.get("authorization")).toBe("Bearer router-key");
    expect(sent[0]!.headers.get("x-api-key")).toBeNull();
    expect(sent[0]!.body).toMatchObject({ model: "anthropic/claude-opus-5.5", provider: { only: ["anthropic"], require_parameters: true } });
  });

  it("takes the model name from the environment", () => {
    expect(modelName({ NODE_ENV: "test" })).toBe(DEFAULT_MODEL);
    expect(modelName({ NODE_ENV: "test", ANTHROPIC_MODEL: "claude-sonnet-5-5" })).toBe("claude-sonnet-5-5");
  });
});

describe("recordings", () => {
  async function record(): Promise<Recordings> {
    const recorder = new RecordingModel(new ScriptedModel({ answer: "Larkspur" }), "model-a");
    await recorder.generate(request);
    return recorder.recordings;
  }

  it("replay the same request, marked as recorded", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "recordings-")), "recordings.json");
    writeRecordings(path, await record());
    expect(await new RecordedModel(readRecordings(path), "model-a").generate(request)).toEqual({
      ok: true, value: { answer: "Larkspur" }, mode: { kind: "recorded", model: "scripted", recordedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/) },
    });
  });

  it.each<[string, Partial<ModelRequest<{ answer: string }>>, string]>([
    ["question", { user: "Who owned it?" }, "model-a"],
    ["prompt", { system: "Answer briefly." }, "model-a"],
    ["prompt version", { promptId: "test-v2" }, "model-a"],
    ["schema", { schema: z.object({ answer: z.string().describe("The owner") }) }, "model-a"],
    ["effort", { effort: "medium" }, "model-a"],
    ["model", {}, "model-b"],
  ])("miss when the %s changes", async (_name, change, model) => {
    expect(await new RecordedModel(await record(), model).generate({ ...request, ...change })).toEqual({
      ok: false, failure: { reason: "not_recorded", message: "No recorded answer exists for this exact question and evidence." },
    });
  });

  it("replay first and ask the live model only for what was never saved", async () => {
    const live = Object.assign(new ScriptedModel({ answer: "Asked live" }), { model: "model-a" });
    const model = new SavedFirstModel(new RecordedModel(await record(), "model-a"), live);
    expect(await model.generate(request)).toMatchObject({ ok: true, value: { answer: "Larkspur" }, mode: { kind: "recorded" } });
    expect(live.requests).toHaveLength(0);
    expect(await model.generate({ ...request, user: "Who owned it?" })).toMatchObject({ ok: true, value: { answer: "Asked live" } });
    expect(live.requests).toHaveLength(1);
  });

  it("do not keep failures", async () => {
    const recorder = new RecordingModel(new ScriptedModel({ failure: "refusal" }), "model-a");
    await recorder.generate(request);
    expect(recorder.recordings).toEqual({});
  });

  it("in the committed file never come from the scripted test model", () => {
    const path = join(import.meta.dirname, "..", "evaluation", "recordings.json");
    expect(Object.values(readRecordings(path)).filter((r) => !/^(anthropic\/)?claude-/.test(r.model))).toEqual([]);
    expect(readFileSync(path, "utf8")).not.toContain("scripted");
  });
});
