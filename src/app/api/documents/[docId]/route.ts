import { fail, withWorkbench } from "../../http.ts";

export const runtime = "nodejs";

interface Context { params: Promise<{ docId: string }> }

export const GET = (_request: Request, { params }: Context) => withWorkbench(async ({ documents }) => {
  const { docId } = await params;
  const document = documents.get(docId);
  return document ? Response.json(document) : fail(404, "There is no document with this ID.");
});
