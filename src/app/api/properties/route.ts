import { z } from "zod";
import { listSorts, problemKinds, type ProblemLevel } from "../../../server/contract.ts";
import { fail, withWorkbench } from "../http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pageSize = 20;

const listSchema = z.object({
  text: z.string().max(200, "Keep the search to 200 characters or fewer.").default(""),
  kind: z.enum(problemKinds).nullable().default(null),
  level: z.enum(["0", "1", "2"]).transform((level) => Number(level) as ProblemLevel).nullable().default(null),
  sort: z.enum(listSorts).default("problems"),
  page: z.string().regex(/^\d{1,6}$/).transform(Number).default(0),
});

/** One page of the list. Sending every property at once would be megabytes. */
export function GET(request: Request): Response | Promise<Response> {
  const query = listSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return fail(400, "This search or filter is not valid.");
  return withWorkbench((workbench) => Response.json(workbench.list({ ...query.data, size: pageSize })));
}
