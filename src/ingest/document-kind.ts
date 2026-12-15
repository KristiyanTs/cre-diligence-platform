export type DocumentKind = "inspection" | "zoning" | "other";

const inspection = /\b(inspections?|environmental|phase (?:i{1,3}|[123])|site (?:assessment|investigation|condition)|subsurface|soils?|groundwater|geotechnical|asbestos|contamina\w*|remediation|sampling|hazardous|building condition|property condition)\b/i;
const zoning = /\b(zoning|land use disclosure)\b/i;

/** What a document is, judged by its printed title and file name. "other" means the app cannot tell. */
export function documentKind({ title, docId }: { title: string; docId: string }): DocumentKind {
  const name = `${title} ${docId.replaceAll("-", " ")}`;
  if (zoning.test(name)) return "zoning";
  return inspection.test(name) ? "inspection" : "other";
}
