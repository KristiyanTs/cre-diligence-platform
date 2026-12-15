import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import type { LanguageModel, ModelReply, ModelRequest } from "./language-model.ts";

// Replays real model replies. Only scripts/record-answers.ts may add to the committed file.

const recordingSchema = z.strictObject({
  promptId: z.string(),
  /** The model that wrote the reply, as it named itself. */
  model: z.string(),
  recordedAt: z.iso.datetime(),
  value: z.unknown(),
});
const recordingsSchema = z.record(z.string(), recordingSchema);
export type Recordings = z.infer<typeof recordingsSchema>;

export const readRecordings = (path: string): Recordings => recordingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
export const writeRecordings = (path: string, recordings: Recordings) =>
  writeFileSync(path, `${JSON.stringify(recordings, null, 2)}\n`);

/** Changes when anything the model sees changes. The JSON array keeps the parts from running together. */
export function recordingKey(model: string, request: ModelRequest<unknown>): string {
  const parts = [model, request.promptId, request.system, request.user, request.effort, z.toJSONSchema(request.schema)];
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

export class RecordedModel implements LanguageModel {
  readonly model: string;
  readonly #recordings: Recordings;

  /** `model` is the model the recordings were requested from. */
  constructor(recordings: Recordings, model: string) {
    this.#recordings = recordings;
    this.model = model;
  }

  async generate<T>(request: ModelRequest<T>): Promise<ModelReply<T>> {
    const recording = this.#recordings[recordingKey(this.model, request)];
    if (!recording) {
      return { ok: false, failure: { reason: "not_recorded", message: "No recorded answer exists for this exact question and evidence." } };
    }
    const parsed = request.schema.safeParse(recording.value);
    if (!parsed.success) {
      return { ok: false, failure: { reason: "invalid_output", message: "The recorded answer does not have the required structure." } };
    }
    return { ok: true, value: parsed.data, mode: { kind: "recorded", model: recording.model, recordedAt: recording.recordedAt } };
  }
}

/** Replays a saved answer where there is one, so the example questions cost nothing, and asks the live model otherwise. */
export class SavedFirstModel implements LanguageModel {
  readonly model: string;
  readonly #saved: RecordedModel;
  readonly #live: LanguageModel;

  constructor(saved: RecordedModel, live: LanguageModel & { model: string }) {
    this.#saved = saved;
    this.#live = live;
    this.model = live.model;
  }

  async generate<T>(request: ModelRequest<T>, signal?: AbortSignal): Promise<ModelReply<T>> {
    const reply = await this.#saved.generate(request);
    return reply.ok || reply.failure.reason !== "not_recorded" ? reply : this.#live.generate(request, signal);
  }
}

/** Passes requests to a live model and keeps each successful reply, including ones that later fail a check. */
export class RecordingModel implements LanguageModel {
  readonly recordings: Recordings = {};
  readonly #inner: LanguageModel;
  readonly #model: string;

  constructor(inner: LanguageModel, model: string) {
    this.#inner = inner;
    this.#model = model;
  }

  async generate<T>(request: ModelRequest<T>, signal?: AbortSignal): Promise<ModelReply<T>> {
    const reply = await this.#inner.generate(request, signal);
    if (reply.ok && reply.mode.kind === "live") {
      this.recordings[recordingKey(this.#model, request)] = {
        promptId: request.promptId, model: reply.mode.model, recordedAt: new Date().toISOString(), value: reply.value,
      };
    }
    return reply;
  }
}
