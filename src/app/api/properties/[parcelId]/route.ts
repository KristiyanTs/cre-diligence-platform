import { fail, withWorkbench } from "../../http.ts";

export const runtime = "nodejs";

interface Context { params: Promise<{ parcelId: string }> }

export const GET = (_request: Request, { params }: Context) => withWorkbench(async (workbench) => {
  const property = workbench.property((await params).parcelId);
  return property ? Response.json(property) : fail(404, "This property is not in the records.");
});
