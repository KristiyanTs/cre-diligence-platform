import { z } from "zod";
import { QueryInputError } from "../../../core/queries.ts";
import { maxQuestionLength } from "../../../components/limits.ts";
import { fail, readText, withWorkbench } from "../http.ts";

export const runtime = "nodejs";

/** 500 characters and a date need far less, in any encoding. */
const maxBodyBytes = 16 * 1024;

/**
 * Questions answered at the same time by this server process, to bound memory and model calls.
 * This is not a limit per user: one busy user can use it up. A public deployment needs one in front.
 */
const maxRunning = 8;
let running = 0;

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

  if (running >= maxRunning) {
    return fail(429, "The server is busy with other questions. Wait a few seconds and try again.");
  }
  running += 1;
  return withWorkbench(async (workbench) => {
    try {
      return Response.json(await workbench.ask(query.data.question, { asOf: query.data.asOf, parcelId: query.data.parcelId, cancelled: request.signal }));
    } catch (error) {
      if (error instanceof QueryInputError) return fail(400, error.message);
      throw error;
    }
  }).finally(() => { running -= 1; });
}
