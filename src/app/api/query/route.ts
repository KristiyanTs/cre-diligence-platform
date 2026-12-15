import { z } from "zod";
import { QueryInputError } from "../../../core/queries.ts";
import { maxQuestionLength } from "../../../components/limits.ts";
import { fail, readText, withWorkbench } from "../http.ts";

export const runtime = "nodejs";
/** A live answer with one correction can take a few minutes. */
export const maxDuration = 300;

/** 500 characters and a date need far less, in any encoding. */
const maxBodyBytes = 16 * 1024;

/**
 * Questions answered at the same time by this server process, to bound memory and model calls.
 * This is not a limit per user: one busy user can use it up. A public deployment needs one in front.
 */
const maxRunning = 8;
let running = 0;

/** Live AI answers per visitor in an hour, kept by each server process. The spending limit on the key is the real cap. */
const liveAnswersPerHour = Number(process.env.LIVE_ANSWERS_PER_HOUR) || 10;
const liveAnswers = new Map<string, number[]>();
const hour = 60 * 60 * 1000;
const visitorOf = (request: Request) => request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
function recentLiveAnswers(visitor: string, now = Date.now()): number[] {
  const recent = (liveAnswers.get(visitor) ?? []).filter((time) => now - time < hour);
  if (recent.length > 0) liveAnswers.set(visitor, recent);
  else liveAnswers.delete(visitor);
  return recent;
}

const querySchema = z.strictObject({
  question: z.string("Enter a question.").trim().min(1, "Enter a question.")
    .max(maxQuestionLength, `Keep the question to ${maxQuestionLength} characters or fewer.`),
  asOf: z.iso.date("Enter the date as YYYY-MM-DD.").optional(),
  /** The property on screen, for a question that names none. */
  parcelId: z.string("Choose a property from the list.").max(100, "Choose a property from the list.").optional(),
});

export async function POST(request: Request): Promise<Response> {
  // Another website can send text/plain from a visitor's browser without asking. JSON needs permission, which is never given.
  const contentType = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return fail(415, "Send the question as application/json.");
  const text = await readText(request, maxBodyBytes);
  if (text === null) return fail(413, "The request is too large.");

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, "The request is not valid JSON.");
  }
  const query = querySchema.safeParse(body);
  if (!query.success) return fail(400, query.error.issues.map((issue) => issue.message).join(" "));

  const visitor = visitorOf(request);
  if (recentLiveAnswers(visitor).length >= liveAnswersPerHour) {
    return fail(429, `This demo writes up to ${liveAnswersPerHour} new AI answers an hour for each visitor, and that limit is reached. The example questions still work, and the property pages need no AI.`);
  }
  if (running >= maxRunning) {
    return fail(429, "The server is busy with other questions. Wait a few seconds and try again.");
  }
  running += 1;
  return withWorkbench(async (workbench) => {
    try {
      const response = await workbench.ask(query.data.question, { asOf: query.data.asOf, parcelId: query.data.parcelId, cancelled: request.signal });
      if (response.mode?.kind === "live") liveAnswers.set(visitor, [...recentLiveAnswers(visitor), Date.now()]);
      return Response.json(response);
    } catch (error) {
      if (error instanceof QueryInputError) return fail(400, error.message);
      throw error;
    }
  }).finally(() => { running -= 1; });
}
