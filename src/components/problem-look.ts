import type { ProblemKind, PropertyRow } from "../server/contract.ts";
import type { IconName } from "./icons.tsx";
import type { Tone } from "./property-wording.ts";

interface Look { name: string; icon: IconName; tone: Tone }

/** How each kind of problem appears on the first screen. */
export const problemLooks: Record<ProblemKind, Look> = {
  debt: { name: "Money is owed", icon: "coin", tone: "bad" },
  split: { name: "Sources disagree", icon: "split", tone: "warn" },
  ban: { name: "Some uses banned", icon: "lock", tone: "bad" },
  work: { name: "Needs repairs", icon: "tool", tone: "warn" },
  inspection: { name: "No inspection", icon: "document", tone: "warn" },
  owner: { name: "Owner unclear", icon: "question", tone: "warn" },
};

const clean: Look = { name: "", icon: "check", tone: "good" };
const other: Look = { name: "", icon: "warning", tone: "warn" };

export const lookOfProblem = (problem: PropertyRow["problems"][number] | undefined): Look => (!problem ? clean : problem.kind ? problemLooks[problem.kind] : other);
