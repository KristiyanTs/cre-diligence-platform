import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { ModelFailure } from "../server/contract.ts";
import type { LanguageModel, ModelReply, ModelRequest } from "./language-model.ts";

export const DEFAULT_MODEL = "claude-opus-5-5";

/** For the whole call, so a call that timed out is not sent and paid for again. synthesize.ts limits the whole answer. */
const TIMEOUT_MS = 120_000;
/** For errors that come back quickly, such as a rate limit. */
const MAX_RETRIES = 1;
/** Covers thinking and the answer together. */
const MAX_TOKENS = 16_000;

const failed = (reason: ModelFailure["reason"], message: string): { ok: false; failure: ModelFailure } =>
  ({ ok: false, failure: { reason, message } });

const REFUSED = "The model declined to answer this question.";

/** OpenRouter can report a refusal as a 403, which otherwise means bad credentials. */
const refusedByOpenRouter = (error: InstanceType<typeof Anthropic.APIError>) =>
  /"error_type":"(refusal|content_policy_violation)"/.test(JSON.stringify(error.error ?? null));

/** Subclasses are tested before the classes they extend. Anything that is not an SDK error is a bug and is thrown. */
function failureFrom(error: unknown) {
  if (error instanceof Anthropic.APIConnectionTimeoutError || error instanceof Anthropic.RequestTimeoutError
    || error instanceof Anthropic.GatewayTimeoutError || error instanceof Anthropic.APIUserAbortError) return failed("timeout", "The model did not answer in time.");
  if (error instanceof Anthropic.APIError && error.status === 402) return failed("unavailable", "The model account is out of credit.");
  if (error instanceof Anthropic.PermissionDeniedError && refusedByOpenRouter(error)) return failed("refusal", REFUSED);
  if (error instanceof Anthropic.RateLimitError) return failed("rate_limited", "The model's rate limit was reached. Try again shortly.");
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError
    || error instanceof Anthropic.CredentialsError) return failed("auth", "The model rejected the credentials, or none are set.");
  if (error instanceof Anthropic.APIConnectionError) return failed("unavailable", "The model service could not be reached.");
  if (error instanceof Anthropic.APIError) {
    return failed("unavailable", `The model service returned an error (${error.status ?? "no status"}): ${error.apiMessage ?? "no details"}`);
  }
  throw error;
}

export class AnthropicModel implements LanguageModel {
  readonly model: string;
  readonly #client: Anthropic;
  readonly #sent: object;

  /** `sent` replaces or adds request fields for a service that needs them. `model` stays the name used for recordings. */
  constructor(client: Anthropic, model: string = DEFAULT_MODEL, sent: object = {}) {
    this.#client = client;
    this.model = model;
    this.#sent = sent;
  }

  async generate<T>(request: ModelRequest<T>, signal?: AbortSignal): Promise<ModelReply<T>> {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    let response: Anthropic.Message;
    try {
      // `create`, not `parse`: `parse` throws on cut-off JSON before stop_reason can be read.
      response = await this.#client.messages.create({
        model: this.model,
        max_tokens: MAX_TOKENS,
        thinking: { type: "adaptive" },
        output_config: { effort: request.effort ?? "high", format: zodOutputFormat(request.schema) },
        system: request.system,
        messages: [{ role: "user", content: request.user }],
        ...this.#sent,
      }, { timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES, signal: signal ? AbortSignal.any([signal, limit]) : limit });
    } catch (error) {
      return failureFrom(error);
    }

    if (response.stop_reason === "refusal") return failed("refusal", REFUSED);
    if (response.stop_reason === "max_tokens" || response.stop_reason === "model_context_window_exceeded") {
      return failed("truncated", "The model's answer was cut off before it finished.");
    }
    if (response.stop_reason !== "end_turn") return failed("invalid_output", `The model stopped unexpectedly (${response.stop_reason}).`);

    const text = response.content.filter((block) => block.type === "text").map((block) => block.text).join("");
    const value = parseJson(text);
    const parsed = request.schema.safeParse(value);
    if (!parsed.success) return failed("invalid_output", "The model's answer did not have the required structure.");
    return { ok: true, value: parsed.data, mode: { kind: "live", model: response.model } };
  }
}

/** Undefined when the text is not JSON. No schema here accepts undefined, so it is reported as invalid. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** `ANTHROPIC_MODEL` overrides the default model. */
export const modelName = (env: NodeJS.ProcessEnv = process.env) => env.ANTHROPIC_MODEL || DEFAULT_MODEL;

/** OpenRouter writes "claude-opus-5-5" as "anthropic/claude-opus-5.5". */
const openRouterName = (model: string) => `anthropic/${model.replace(/-(\d+)-(\d+)$/, "-$1.$2")}`;

/**
 * Uses OpenRouter if its key is set. Otherwise the SDK finds Anthropic credentials itself, and without any,
 * each call returns an "auth" failure.
 */
export function createAnthropicModel(env: NodeJS.ProcessEnv = process.env, fetch?: typeof globalThis.fetch): AnthropicModel {
  const model = modelName(env);
  if (!env.OPENROUTER_API_KEY) return new AnthropicModel(new Anthropic({ fetch }), model);
  // `apiKey: null` keeps an Anthropic key in the environment from being sent to OpenRouter.
  const client = new Anthropic({ apiKey: null, authToken: env.OPENROUTER_API_KEY, baseURL: "https://openrouter.ai/api", fetch });
  // Only Anthropic's own servers, and only if they support every field sent. Others may ignore the answer schema.
  return new AnthropicModel(client, model, { model: openRouterName(model), provider: { only: ["anthropic"], require_parameters: true } });
}
