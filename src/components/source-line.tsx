import type { DocumentSource, Source } from "../core/registry.ts";
import { buttonStyle } from "./ui.tsx";
import { registryPlace } from "./wording.ts";

/** Where a record or a document statement comes from. */
export function SourceLine({ source, onOpenPage }: { source: Source; onOpenPage: (source: DocumentSource) => void }) {
  if (source.kind === "registry") return <span className="wrap-anywhere">{registryPlace(source)}</span>;
  return (
    <span>
      <q className="block">{source.quote.replace(/\s+/g, " ").trim()}</q>
      <button type="button" className={`mt-2 ${buttonStyle}`} aria-label={`Open page ${source.page}: ${source.quote}`} onClick={() => onOpenPage(source)}>Open page {source.page}</button>
    </span>
  );
}
