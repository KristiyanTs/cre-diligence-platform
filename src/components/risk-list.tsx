import type { Fact, ParcelRisks, RiskKind } from "../server/contract.ts";
import type { IconName } from "./icons.tsx";
import { ProofButtons } from "./proof-button.tsx";
import type { Tone } from "./property-wording.ts";
import { ToneIcon } from "./ui.tsx";

/** `graph` holds the records behind the fact. */
export type OpenRisk = (fact: Fact, graph: ParcelRisks["graph"]) => void;

const look: Record<RiskKind, { icon: IconName; tone: Tone }> = {
  lien: { icon: "coin", tone: "bad" }, conflict: { icon: "split", tone: "bad" }, covenant: { icon: "lock", tone: "bad" },
  affiliate_lien: { icon: "coin", tone: "warn" }, possible_lien: { icon: "question", tone: "warn" }, unfinished_work: { icon: "tool", tone: "warn" }, unread: { icon: "document", tone: "warn" },
  prohibited_use: { icon: "cross", tone: "plain" }, conditional_use: { icon: "question", tone: "plain" }, missing_document: { icon: "document", tone: "plain" },
};

export const RiskList = ({ risks, graph, onOpen }: ParcelRisks & { onOpen: OpenRisk }) => (
  <ul className="divide-y divide-line">
    {risks.map((risk) => (
      <li key={`${risk.kind} ${risk.subject}`} className="flex items-start gap-4 py-4">
        <ToneIcon {...look[risk.kind]} />
        <div className="min-w-0"><p className="font-semibold wrap-anywhere">{risk.title}</p><ProofButtons facts={risk.facts} graph={graph} onOpen={(fact) => onOpen(fact, graph)} /></div>
      </li>
    ))}
  </ul>
);
