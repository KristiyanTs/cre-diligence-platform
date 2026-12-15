import type { z } from "zod";
import type { AnswerMode, ModelFailure } from "../server/contract.ts";

export interface ModelRequest<T> {
  /** Names the prompt and its version, e.g. "synthesis-v3". Part of the recording key. */
  promptId: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  /** How much the model thinks. "high" if left out. */
  effort?: "medium" | "high";
}

export type ModelReply<T> =
  | { ok: true; value: T; mode: Exclude<AnswerMode, { kind: "no_model" }> }
  | { ok: false; failure: ModelFailure };

/** The only way the app talks to a model. Tests use a scripted implementation. */
export interface LanguageModel {
  /** `signal` stops a live call that is still running. It is reported as a timeout. */
  generate<T>(request: ModelRequest<T>, signal?: AbortSignal): Promise<ModelReply<T>>;
}
