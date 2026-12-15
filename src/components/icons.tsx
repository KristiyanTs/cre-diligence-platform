const paths = {
  home: "M3 11 12 3l9 8v10h-6v-6H9v6H3z",
  apartments: "M7 2h10a2 2 0 0 1 2 2v18H5V4a2 2 0 0 1 2-2zM9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 22v-3h4v3",
  shop: "M3 9 5 3h14l2 6M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0M5 12v9h14v-9M10 21v-5h4v5",
  mixed: "M4 11 12 4l8 7M6 10v11h12V10M6 15h12M11 21v-3h2v3",
  office: "M5 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zM8 7V4h8v3M3 13h18",
  factory: "M3 21V9l6 4V9l6 4V4h6v17zM8 17h.01M13 17h.01",
  cross: "M6 6l12 12M18 6 6 18",
  check: "m4 12 6 6L20 6",
  warning: "M12 3 2 20h20zM12 10v4M12 17h.01",
  question: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01",
  document: "M6 2h8l5 5v15H6zM14 2v5h5M9 13h7M9 17h7",
  register: "M20 5c0 1.7-3.6 3-8 3S4 6.700 4 5s3.600-3 8-3 8 1.300 8 3zM4 5v14c0 1.700 3.600 3 8 3s8-1.300 8-3V5M4 12c0 1.700 3.600 3 8 3s8-1.300 8-3",
  coin: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM15 9c-.5-1-1.600-1.500-3-1.500-1.700 0-3 .8-3 2.200 0 3 6 1.500 6 4.600 0 1.400-1.300 2.200-3 2.200-1.400 0-2.500-.5-3-1.500M12 5.500v13",
  split: "M12 21v-8M12 13 5 6M12 13l7-7M5 11V6h5M14 6h5v5",
  next: "M5 12h14M13 6l6 6-6 6",
  back: "M19 12H5M11 6l-6 6 6 6",
  tool: "M14.500 6.500a4.500 4.500 0 0 1 6-1.500l-3 3 1 2 2 1 2-2a4.500 4.500 0 0 1-6.500 4.500L8 21a2.500 2.500 0 0 1-4-4l8-7.500",
  lock: "M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2zM8 11V7a4 4 0 0 1 8 0v4",
  spark: "M12 3l2 6 6 3-6 3-2 6-2-6-6-3 6-3z",
  copy: "M9 9h11v12H9zM5 15H4V3h11v2",
  search: "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM16 16l5 5",
  pause: "M8 5v14M16 5v14",
  play: "M8 5l11 7-11 7z",
  pin: "M12 21s7-6.200 7-11.500A7 7 0 0 0 5 9.500C5 14.800 12 21 12 21zM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5z",
  network: "M9 3h6v5H9zM2 16h6v5H2zM16 16h6v5h-6zM12 8v4M5 16v-4h14v4",
} as const;
export type IconName = keyof typeof paths;

/** Decoration only: the words beside it carry the meaning. */
export const Icon = ({ name, className = "size-6" }: { name: IconName; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
    <path d={paths[name]} />
  </svg>
);
