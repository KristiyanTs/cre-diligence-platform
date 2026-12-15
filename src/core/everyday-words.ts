import type { Use } from "./registry.ts";

// Registry terms as a buyer would say them, for text that only people read.

export const everydayUse: Record<Use, string> = {
  mixed_use: "homes above shops", multifamily_residential: "apartment building", retail: "shops", office: "offices", light_industrial: "light industry",
};

const debtNames: Record<string, string> = { mortgage: "mortgage", tax: "unpaid tax", judgment: "court debt", mechanics: "builder's debt" };
export const debtName = (lienType: string) => debtNames[lienType.toLowerCase()] ?? `${lienType} debt`;
