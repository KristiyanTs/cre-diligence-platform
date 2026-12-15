import { fail, withWorkbench } from "../http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The records connected to one property. All records together would be too many to draw. */
export const GET = (request: Request) => withWorkbench((workbench) => {
  const graph = workbench.connected(new URL(request.url).searchParams.get("parcel") ?? "");
  return graph ? Response.json(graph) : fail(404, "This property is not in the records.");
});
