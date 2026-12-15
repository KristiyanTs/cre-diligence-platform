"use client";
import { useEffect, useRef, useState } from "react";
import type { PropertyRow } from "../server/contract.ts";
import { BuildingArt } from "./building-art.tsx";
import { Icon } from "./icons.tsx";
import { lookOfProblem } from "./problem-look.ts";
import { toneStyle } from "./ui.tsx";

const scanEvery = 3900;

/** Roofs in the distance. The same every time. */
function skyline(count: number, low: number, high: number, step: number): string {
  const width = 1000 / count;
  const blocks = Array.from({ length: count }, (_, i) => {
    const top = 100 - (low + (Math.sin(i * step) / 2 + 0.5) * (high - low));
    return `V${top.toFixed(0)}${i % 4 === 1 ? `l${(width / 2).toFixed(1)} -9 ${(width / 2).toFixed(1)} 9` : `h${width.toFixed(1)}`}`;
  });
  return `M0 100${blocks.join("")}V100z`;
}
const [far, near] = [skyline(34, 30, 92, 2.3), skyline(26, 20, 84, 4.1)];
const Skyline = ({ path, className }: { path: string; className: string }) => (
  <svg viewBox="0 0 1000 100" preserveAspectRatio="none" fill="currentColor" className={className}><path d={path} /></svg>
);

const clouds = [{ top: 6, width: 104, seconds: 95, start: -20 }, { top: 34, width: 70, seconds: 70, start: -52 }, { top: 2, width: 86, seconds: 120, start: -98 }];
const cars = [
  { color: "#ff6650", left: false, bottom: 2, seconds: 17, start: -4 }, { color: "#ffc233", left: true, bottom: 12, seconds: 23, start: -15 },
  { color: "#22c08b", left: false, bottom: 2, seconds: 26, start: -19 }, { color: "#7fa0ff", left: true, bottom: 12, seconds: 19, start: -6 },
];

/** The road in front of the buildings. Decoration only. */
export const Road = ({ traffic = cars.length }: { traffic?: number }) => (
  <div aria-hidden="true" className="road">
    {cars.slice(0, traffic).map(({ color, left, bottom, seconds, start }) => (
      <svg key={color} viewBox="0 0 46 20" className={`road-car ${left ? "road-car-left" : ""}`} style={{ bottom, animationDuration: `${seconds}s`, animationDelay: `${start}s` }}>
        <path d="M46 9 78 5v13L46 13z" fill="#ffe9a0" opacity=".28" />
        <path d="M2 15V9l6-1 5-6h16l7 6 8 2v5z" fill={color} /><path d="M15 4h6v4h-10zM23 4h5l5 4H23z" fill="#dcecff" />
        {[12, 35].map((x) => <g key={x}><circle cx={x} cy="15" r="4" fill="#14132c" /><circle cx={x} cy="15" r="1.5" fill="#b9b7cf" /></g>)}
      </svg>
    ))}
  </div>
);

export const PauseButton = ({ paused, onPause }: Pick<Props, "paused" | "onPause">) => (
  <button type="button" className="street-pause" aria-label={paused ? "Play the animation" : "Pause the animation"} onClick={() => onPause(!paused)}><Icon name={paused ? "play" : "pause"} className="size-4" /></button>
);

interface Props {
  properties: PropertyRow[];
  /** Holds the scan back, for example while search results cover the street. */
  busy: boolean;
  paused: boolean;
  onPause: (paused: boolean) => void;
  onOpen: (row: PropertyRow, drawing: Element | null) => void;
}

/**
 * A moving street that shows what the app does: it checks one building after another and names what it found.
 * Every building is a property in the list below, which is where the keyboard and screen readers find it.
 */
export function Street({ properties, busy, paused, onPause, onOpen }: Props) {
  const street = useRef<HTMLDivElement>(null);
  const [scanned, setScanned] = useState<string | null>(null);

  useEffect(() => {
    if (busy || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let last = -1;
    const scan = () => {
      const all = [...street.current!.querySelectorAll<HTMLElement>(".lot")];
      // Not out of sight, not while the reader looks at one, and never the last one or its neighbor.
      const isWatched = !document.hidden && street.current!.getBoundingClientRect().bottom > 0 && !street.current!.querySelector(".lot:hover");
      const inView = all.flatMap((lot, i) => {
        const { left, right } = lot.getBoundingClientRect();
        return left > 40 && right < window.innerWidth - 40 && Math.abs(i - last) > 1 ? [i] : [];
      });
      const next = isWatched ? inView[Math.floor(Math.random() * inView.length)] : undefined;
      if (next !== undefined) last = next;
      setScanned(next === undefined ? null : properties[next]!.id);
    };
    const first = setTimeout(scan, 1100);
    const timer = setInterval(scan, scanEvery);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      setScanned(null);
    };
  }, [busy, paused, properties]);

  useEffect(() => {
    if (paused) return;
    const follow = (event: PointerEvent) => {
      if (event.pointerType === "mouse") street.current?.style.setProperty("--shift", String(1 - (event.clientX / window.innerWidth) * 2));
    };
    window.addEventListener("pointermove", follow);
    return () => window.removeEventListener("pointermove", follow);
  }, [paused]);

  return (
    <div ref={street} className={`street ${paused ? "street-paused" : ""}`}>
      <div aria-hidden="true">
        <Skyline path={far} className="street-far" /><Skyline path={near} className="street-near" />
        {clouds.map(({ top, width, seconds, start }) => (
          <svg key={top} viewBox="0 0 120 44" fill="currentColor" className="street-cloud" style={{ top, width, animationDuration: `${seconds}s`, animationDelay: `${start}s` }}>
            <path d="M20 44a15 15 0 0 1 2-30 22 22 0 0 1 42-4 17 17 0 0 1 28 8 13 13 0 0 1 6 26z" />
          </svg>
        ))}
        <div className="street-lots">
          {properties.map((row, i) => {
            const { icon, tone } = lookOfProblem(row.problems[0]);
            return (
              <div key={row.id} className={`lot ${scanned === row.id ? "lot-scanned" : ""}`} style={{ animationDelay: `${i * 45}ms` }} onClick={(e) => onOpen(row, e.currentTarget.querySelector("svg"))}>
                <BuildingArt use={row.use} className="lot-building" />
                <span className="lot-lens" />
                <span className="lot-tag"><span className={`grid size-6 place-items-center rounded-full ${toneStyle[tone]}`}><Icon name={icon} className="size-[15px]" /></span>{row.problems[0]?.text ?? "Nothing serious"}</span>
              </div>
            );
          })}
        </div>
      </div>
      <Road />
      <PauseButton paused={paused} onPause={onPause} />
    </div>
  );
}
