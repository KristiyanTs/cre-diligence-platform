import { withWorkbench } from "../http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => withWorkbench((workbench) => Response.json(workbench.status()));
