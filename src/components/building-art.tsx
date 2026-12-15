import type { ReactNode } from "react";

// Drawings of the kinds of building in the list, on the same ground line. Chosen by existing use, so a new property gets one too.

interface WindowsProps { x: number; y: number; columns: number; rows: number; stepX: number; stepY: number; width: number; height: number }

const Windows = ({ x, y, columns, rows, stepX, stepY, width, height }: WindowsProps) =>
  Array.from({ length: columns * rows }, (_, n) => {
    const column = n % columns, row = Math.floor(n / columns);
    return <rect key={n} x={x + column * stepX} y={y + row * stepY} width={width} height={height} rx="2" fill={(column + row) % 3 ? "#fff3c4" : "#8fc5f5"} />;
  });

const Awning = ({ x, y, width, color }: { x: number; y: number; width: number; color: string }) => {
  const count = Math.round(width / 12), step = width / count;
  return Array.from({ length: count }, (_, i) => (
    <path key={i} d={`M${x + i * step} ${y}h${step}v12a${step / 2} 6 0 0 1-${step} 0z`} fill={i % 2 ? "#fff" : color} />
  ));
};

const Tree = ({ x, height = 26 }: { x: number; height?: number }) => (
  <>
    <rect x={x - 2} y={220 - height} width="4" height={height} fill="#8a5a3c" />
    <g data-sways><circle cx={x} cy={216 - height} r="13" fill="#2fae7d" /><circle cx={x - 4} cy={212 - height} r="7" fill="#4fca99" /></g>
  </>
);

const emptyWorkshop = (
  <>
    <rect x="18" y="138" width="128" height="82" fill="#e2735a" />
    <path d="M18 138v-26l32 26v-26l32 26v-26l32 26v-26l32 26z" fill="#b9503b" /><path d="M126 138V74h14v64z" fill="#9b3f2e" />
    <path d="M110 138h36v82h-36z" fill="#00000014" />
    {[28, 55, 82].map((x) => <rect key={x} x={x} y="152" width="20" height="22" rx="2" fill="#cfd8e6" />)}
    <path d="m28 152 20 22M82 152l20 22" stroke="#7a4a3d" strokeWidth="3" />
    <rect x="62" y="186" width="34" height="34" fill="#6b3428" /><path d="M62 194h34M62 202h34M62 210h34" stroke="#8d4a3a" strokeWidth="2" />
  </>
);
const shopsAndOffices = (
  <>
    <rect x="30" y="82" width="104" height="138" fill="#4f7cff" /><rect x="106" y="82" width="28" height="138" fill="#00000018" />
    <rect x="24" y="76" width="116" height="10" rx="3" fill="#2f4fc0" />
    <Windows x={40} y={96} columns={4} rows={2} stepX={23} stepY={38} width={14} height={22} />
    <rect x="30" y="178" width="104" height="42" fill="#233a94" /><rect x="38" y="192" width="38" height="28" fill="#bfe0ff" /><rect x="86" y="192" width="20" height="28" fill="#ffd76a" />
    <Awning x={28} y={178} width={108} color="#ff6650" />
  </>
);
const shops = (
  <>
    <rect x="26" y="130" width="112" height="90" fill="#ffd27a" /><path d="M18 130 34 104h96l16 26z" fill="#d9803a" />
    <rect x="36" y="172" width="46" height="36" fill="#bfe0ff" /><rect x="96" y="172" width="26" height="48" fill="#b1602a" />
    <Awning x={28} y={152} width={108} color="#22c08b" /><Tree x={12} />
  </>
);
const parkingLot = (
  <>
    <rect x="2" y="150" width="62" height="70" fill="#b7a58c" /><path d="M-2 150 33 130l35 20z" fill="#8a7558" />
    <rect x="14" y="174" width="38" height="46" fill="#6b5a43" /><path d="M14 183h38M14 192h38M14 201h38M14 210h38" stroke="#8a7558" strokeWidth="2" />
    <path d="M68 214h94v6H68z" fill="#59617f" /><rect x="112" y="136" width="5" height="78" fill="#59617f" /><rect x="97" y="112" width="35" height="35" rx="7" fill="#2f5bff" />
    <text x="114.5" y="138" textAnchor="middle" fontSize="24" fontWeight="800" fill="#fff">P</text>
    {[[72, "#ff6650"], [104, "#ffc233"], [134, "#22c08b"]].map(([x, color]) => (
      <g key={x}>
        <path d={`M${x} 211v-8l6-9h15l6 9v8z`} fill={String(color)} />
        <circle cx={Number(x) + 7} cy="212" r="4" fill="#1b1a3a" /><circle cx={Number(x) + 20} cy="212" r="4" fill="#1b1a3a" />
      </g>
    ))}
  </>
);
const offices = (
  <>
    <rect x="38" y="96" width="90" height="124" fill="#2bb58b" /><rect x="104" y="96" width="24" height="124" fill="#00000018" /><path d="M32 96 83 66l51 30z" fill="#14805f" />
    <Windows x={49} y={110} columns={3} rows={3} stepX={25} stepY={28} width={16} height={18} />
    <rect x="71" y="194" width="24" height="26" rx="3" fill="#0f5f47" /><Tree x={20} height={30} /><Tree x={146} />
  </>
);
const warehouse = (
  <>
    <rect x="4" y="122" width="158" height="98" fill="#e9edf6" /><path d="M4 122 83 96l79 26z" fill="#8fa0c4" /><path d="M4 134h158" stroke="#4f7cff" strokeWidth="7" />
    <path d="M83 150v22M73 155l20 12M93 155l-20 12" stroke="#4f7cff" strokeWidth="3" strokeLinecap="round" />
    {[14, 62, 110].map((x) => (
      <g key={x}><rect x={x} y="182" width="38" height="38" fill="#6d7da3" /><path d={`M${x} 191h38M${x} 200h38M${x} 209h38`} stroke="#8fa0c4" strokeWidth="2" /></g>
    ))}
  </>
);

const drawings: [RegExp, ReactNode][] = [
  [/workshop|factory|industrial/i, emptyWorkshop], [/warehouse|cold storage/i, warehouse], [/parking|yard|storage/i, parkingLot],
  [/retail.*office|office.*retail/i, shopsAndOffices], [/retail|shop/i, shops],
];

export const BuildingArt = ({ use, className }: { use: string; className: string }) => (
  <svg viewBox="-4 66 174 154" aria-hidden="true" className={className}>{drawings.find(([words]) => words.test(use))?.[1] ?? offices}</svg>
);
