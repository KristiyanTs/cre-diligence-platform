import type { PropertyDetail } from "../server/contract.ts";
import { Icon, type IconName } from "./icons.tsx";
import { shortCompanyName } from "./property-wording.ts";
import { placeLink } from "./use-place.ts";
import { formatMoney } from "./wording.ts";

/** A longer column is cut, with a count of the rest. */
const maxShown = 5;

const Box = ({ icon, title, note, current = false, owed = false }: { icon: IconName; title: string; note: string; current?: boolean; owed?: boolean }) => (
  <div className={`flex w-full items-center gap-3 rounded-2xl border-2 px-3 py-2.5 text-left leading-snug ${current ? "border-brand bg-brand-soft" : "border-line bg-white"}`}>
    <Icon name={icon} className="hidden size-6 text-brand sm:block" />
    <span className="min-w-0"><strong className="block text-[15px] wrap-anywhere">{title}</strong><span className={`text-sm ${owed ? "font-semibold text-bad" : "text-soft"}`}>{note}</span></span>
  </div>
);
const Line = ({ label }: { label: string }) => (
  <div className="relative h-9"><span className="absolute inset-y-0 left-1/2 border-l-[3px] border-kerb" /><span className="absolute top-1/2 left-1/2 ml-3 -translate-y-1/2 text-sm font-semibold text-soft">{label}</span></div>
);

/** Who controls the owners of several properties, read from top to bottom. The others are links to their pages. */
export function OwnershipChart({ currentId, group: { head, properties } }: { currentId: string; group: NonNullable<PropertyDetail["group"]> }) {
  const owners = [...new Map(properties.map((p) => [p.owner.companyId, p.owner])).values()];
  const side = (i: number) => (owners.length === 1 ? "hidden" : i === 0 ? "left-1/2 right-0" : i === owners.length - 1 ? "left-0 right-1/2" : "inset-x-0");
  return (
    <figure className="mx-auto mt-4 max-w-[640px]">
      <figcaption className="sr-only">{head.name} controls or is the owner of {properties.length} properties.</figcaption>
      <div className="mx-auto w-full max-w-[260px]"><Box icon="office" title={shortCompanyName(head.name)} note="In control" /></div>
      <Line label={owners.length === 1 ? "" : owners.length === 2 ? "controls both" : "controls all"} />
      <ul className="grid auto-cols-fr grid-flow-col">
        {owners.map((owner, i) => {
          const own = properties.filter((p) => p.owner.companyId === owner.companyId).toSorted((a, b) => Number(b.id === currentId) - Number(a.id === currentId));
          return (
            <li key={owner.companyId} className="relative px-1.5 sm:px-3">
              <span className={`absolute top-0 border-t-[3px] border-kerb ${side(i)}`} />
              <Line label="" />
              {owner.companyId !== head.companyId && <><Box icon="office" title={shortCompanyName(owner.name)} note="Owner company" /><Line label="owns" /></>}
              <div className="space-y-2">
                {own.slice(0, maxShown).map(({ id, address, owed, debtText }) => {
                  const box = <Box icon={owed > 0 ? "coin" : "home"} title={address} current={id === currentId} owed={owed > 0} note={owed > 0 ? `${formatMoney(owed)} ${debtText}` : "No debt on it"} />;
                  return id === currentId ? <div key={id}>{box}</div> : <a key={id} href={placeLink({ parcelId: id, topic: "owner", answer: null })} className="block rounded-2xl hover:opacity-80">{box}</a>;
                })}
                {own.length > maxShown && <p className="text-center text-sm text-soft">and {own.length - maxShown} more</p>}
              </div>
            </li>
          );
        })}
      </ul>
    </figure>
  );
}
