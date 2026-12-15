import type { PropertySummary, UseFinding } from "../server/contract.ts";
import { Icon } from "./icons.tsx";
import { openDisputes, permissionLabel, namesOfUses } from "./property-wording.ts";
import { toneStyle } from "./ui.tsx";
import { formatLongDate } from "./wording.ts";

/** How the rule for one use changed over time. Nothing is drawn when it never did. */
export function UseTimeline({ finding }: { finding: UseFinding }) {
  const periods = finding.periods.filter((p, i, all) => i === 0 || p.permission !== all[i - 1]!.permission);
  if (periods.length < 2) return null;
  return (
    <ol className="mt-3 flex flex-col gap-1.5 sm:flex-row" aria-label={`${namesOfUses[finding.use].name}, oldest rule first`}>
      {periods.map((period, i) => {
        const { icon, text, tone } = permissionLabel[period.permission];
        return (
          <li key={period.from} className={`flex-1 rounded-2xl p-4 text-[15px] leading-snug ${toneStyle[tone]}`}>
            <strong className="mb-0.5 flex items-center gap-1.5 text-[17px]"><Icon name={icon} className="size-5" />{text}</strong>
            {i === periods.length - 1 ? "Since" : "From"} {formatLongDate(period.from)}
          </li>
        );
      })}
    </ol>
  );
}

/** Each source with what it would mean for this use. Both sides are always shown, and none is picked. */
export function WhoSaysWhat({ finding, property }: { finding: UseFinding; property: PropertySummary }) {
  const disputes = openDisputes(finding);
  if (disputes.length === 0) return null;
  const sides = [
    { source: "City zoning register", permission: finding.permission, detail: property.zoning.map((z) => `${z.district} zone, since ${formatLongDate(z.since)}`).join(" and ") },
    ...disputes.map((d) => ({ source: `${d.documentTitle}, ${formatLongDate(d.issuedOn)}`, permission: d.permission, detail: `${d.district} zone` })),
  ];
  return (
    <ul className="mt-3 grid gap-3 sm:auto-cols-fr sm:grid-flow-col">
      {sides.map(({ source, permission, detail }) => {
        const { icon, text, tone } = permissionLabel[permission];
        return (
          <li key={source} className={`rounded-2xl p-5 ${toneStyle[tone]}`}>
            <span className="text-[15px]">{source}</span>
            <strong className="my-1 flex items-center gap-2 text-[22px] leading-tight"><Icon name={icon} />{text}</strong>{detail}
          </li>
        );
      })}
    </ul>
  );
}
