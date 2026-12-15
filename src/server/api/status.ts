import { withWorkbench } from "./http.ts";


export const GET = () => withWorkbench((workbench) => Response.json(workbench.status()));
