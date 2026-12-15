import answerKey from "../../data/answer-key.json";
import { WorkbenchPage, type Example } from "../components/workbench-page.tsx";

/** One of each kind: history, an untrue statement, a conflict, debts with inspections, and a gap. The labels are the questions in short. */
const shown: Record<string, Pick<Example, "label" | "use">> = {
  Q01: { label: "Can I build homes above shops?", use: "mixed_use" },
  Q04: { label: "Is the owner's statement about debts true?", use: null },
  Q05: { label: "Can it become an apartment building?", use: "multifamily_residential" },
  Q08: { label: "What debts and ground problems are there?", use: null },
  Q09: { label: "What cleanup does it need?", use: null },
};
// Holdout questions are kept for a final check, so the page never offers them.
const examples = answerKey.questions.flatMap((q): Example[] => {
  const example = shown[q.id];
  return q.split === "dev" && example ? [{ question: q.question, ...example }] : [];
});

export default function Page() {
  return <WorkbenchPage examples={examples} />;
}
