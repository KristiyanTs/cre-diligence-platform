import * as document from "../../../server/api/document.ts";
import * as documentPdf from "../../../server/api/document-pdf.ts";
import * as graph from "../../../server/api/graph.ts";
import { fail } from "../../../server/api/http.ts";
import * as properties from "../../../server/api/properties.ts";
import * as property from "../../../server/api/property.ts";
import * as query from "../../../server/api/query.ts";
import * as status from "../../../server/api/status.ts";

// One route for the whole API, so one server start loads the records for every request. On Vercel each route
// file becomes its own function, and each would load all 5,000 properties when it first starts.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** A live answer with one correction can take a few minutes. */
export const maxDuration = 300;

interface Context { params: Promise<{ path: string[] }> }

const notFound = () => fail(404, "There is nothing at this address.");
const given = <T extends object>(values: T) => ({ params: Promise.resolve(values) });

export async function GET(request: Request, { params }: Context): Promise<Response> {
  const [first, second, third, ...rest] = (await params).path;
  if (rest.length > 0) return notFound();
  if (first === "status" && !second) return status.GET();
  if (first === "graph" && !second) return graph.GET(request);
  if (first === "properties" && !second) return properties.GET(request);
  if (first === "properties" && second && !third) return property.GET(request, given({ parcelId: second }));
  if (first === "documents" && second && !third) return document.GET(request, given({ docId: second }));
  if (first === "documents" && second && third === "pdf") return documentPdf.GET(request, given({ docId: second }));
  return notFound();
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const path = (await params).path;
  return path.length === 1 && path[0] === "query" ? query.POST(request) : notFound();
}
