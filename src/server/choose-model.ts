import { AnthropicModel, createAnthropicModel, modelName } from "../llm/anthropic-model.ts";
import { RecordedModel, SavedFirstModel, type Recordings } from "../llm/recorded-model.ts";
import type { LanguageModel } from "../llm/language-model.ts";
import type { AnswerMode } from "./contract.ts";

const modes = ["live", "recorded", "no_model"] as const;

export interface ModelChoice { model: LanguageModel | null; mode: { kind: AnswerMode["kind"]; model: string | null } }

/**
 * ANSWER_MODE decides. Without it: live if a key is set, else recorded if recordings exist, else no model.
 * Someone signed in with `ant auth login` has no key in the environment and sets ANSWER_MODE=live.
 * SAVED_ANSWERS_FIRST=true makes a live server replay saved answers where they exist, as the public demo does.
 * SAVED_ANSWERS_MODEL picks whose saved answers, so a demo can replay Opus and ask a faster model live.
 */
export function chooseModel(env: NodeJS.ProcessEnv, recordings: Recordings, createLive: () => AnthropicModel = () => createAnthropicModel(env)): ModelChoice {
  const asked = env.ANSWER_MODE;
  const kind = modes.find((m) => m === asked);
  if (asked && !kind) throw new Error(`ANSWER_MODE must be one of ${modes.join(", ")}, not "${asked}"`);
  const hasKey = Boolean(env.OPENROUTER_API_KEY || env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
  const chosen = kind ?? (hasKey ? "live" : Object.keys(recordings).length > 0 ? "recorded" : "no_model");
  if (chosen === "no_model") return { model: null, mode: { kind: chosen, model: null } };
  const saved = new RecordedModel(recordings, env.SAVED_ANSWERS_MODEL || modelName(env));
  const model = chosen !== "live" ? saved : env.SAVED_ANSWERS_FIRST === "true" ? new SavedFirstModel(saved, createLive()) : createLive();
  return { model, mode: { kind: chosen, model: model.model } };
}
