"use client";
import { useState } from "react";
import type { PropertyDetail } from "../server/contract.ts";
import { Icon } from "./icons.tsx";
import { cardStyle } from "./ui.tsx";

const views = [{ name: "Map", type: "m", zoom: 16 }, { name: "Satellite", type: "k", zoom: 18 }] as const;

interface Props { location: NonNullable<PropertyDetail["location"]>; address: string }

/** Google's embedded map. This form of its address needs no key, so there is none to set up or to leak. */
export function MapCard({ location: { latitude, longitude }, address }: Props) {
  const [view, setView] = useState<(typeof views)[number]>(views[0]);
  const place = `${latitude},${longitude}`;
  return (
    <section aria-labelledby="map-title" className={`${cardStyle} flex flex-col overflow-hidden p-0! lg:self-start`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3.5 pr-4 pl-5">
        {/* The sample properties do not exist, so a pin without a word would mark somebody's real building. */}
        <div><h2 id="map-title" className="text-xl leading-tight font-extrabold tracking-tight">Where it is</h2><p className="text-sm text-soft">Sample location</p></div>
        <div role="group" aria-label="Kind of map" className="flex rounded-full bg-plain-soft p-[3px]">
          {views.map((v) => (
            <button key={v.name} type="button" aria-pressed={v === view} onClick={() => setView(v)} className={`min-h-10 rounded-full px-3.5 text-[15px] font-semibold ${v === view ? "bg-white text-brand-text shadow-[0_1px_4px_#1b1a3a2e]" : ""}`}>{v.name}</button>
          ))}
        </div>
      </div>
      <div className="relative grid h-[300px] place-items-center bg-[#dfe9f5] text-center lg:h-[360px]">
        <p className="text-soft">Loading the map…</p>
        <iframe
          key={view.name} title={`Map showing ${address}`} src={`https://maps.google.com/maps?q=${place}&z=${view.zoom}&t=${view.type}&hl=en&output=embed`}
          loading="lazy" referrerPolicy="no-referrer" allowFullScreen className="absolute inset-0 size-full border-0"
        />
      </div>
      <a href={`https://www.google.com/maps/search/?api=1&query=${place}`} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center gap-2 px-5 font-semibold text-brand-text hover:underline">
        <Icon name="pin" className="size-5" />Open in Google Maps<span className="sr-only"> (new tab)</span>
      </a>
    </section>
  );
}
