import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fail, withWorkbench } from "../../../http.ts";

export const runtime = "nodejs";

interface Context { params: Promise<{ docId: string }> }

export const GET = (_request: Request, { params }: Context) => withWorkbench(async ({ documents }) => {
  const { docId } = await params;
  // The path is built only from an ID the workbench already knows, never from the request.
  const document = documents.get(docId);
  if (!document) return fail(404, "There is no document with this ID.");
  if (document.textOnly) return fail(404, "Only the text of this document is on file, not its PDF.");
  const pdf = await readFile(join(process.cwd(), "data", "documents", `${document.docId}.pdf`));
  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
