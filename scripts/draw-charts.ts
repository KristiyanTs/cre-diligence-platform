// Draws the charts in the documentation: npm run charts
// Scores come from the newest saved run without a model, parcel risks from the app itself.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkbench } from "../src/server/create-workbench.ts";
import type { RiskKind } from "../src/server/contract.ts";

const root = join(import.meta.dirname, "..");
const WIDTH = 760;

/** Measured on 2026-12-14 with `node scripts/measure-retrieval.ts 12`, parcel filter on. */
const searchAlone = [["Keywords alone", 11], ["Keywords and vectors", 14], ["Vectors alone", 16]] as const;

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const text = (x: number, y: number, value: string | number, style = "", anchor = "start") =>
  `<text x="${x}" y="${y}" text-anchor="${anchor}" class="${style}">${escape(String(value))}</text>`;
/** Square at the baseline on the left, rounded at the end of the value. */
const bar = (x: number, y: number, width: number, style: string) =>
  `<path class="${style}" d="M${x} ${y}h${width - 4}a4 4 0 0 1 4 4v10a4 4 0 0 1 -4 4h${4 - width}z"/>`;

function save(name: string, title: string, subtitle: string, description: string, height: number, body: string[]): void {
  writeFileSync(join(root, "docs", "charts", `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${height}" width="${WIDTH}" height="${height}" role="img" aria-label="${escape(description)}">
<style>
  text { font: 13px system-ui, -apple-system, "Segoe UI", sans-serif; fill: #191919 }
  .title { font-size: 16px; font-weight: 600 } .quiet { fill: #666666 } .strong { font-weight: 600 }
  .surface { fill: #ffffff } .mark { fill: #257de0 } .rest { fill: #d9d9d9 } .line { stroke: #e4e4e4 }
  @media (prefers-color-scheme: dark) {
    text { fill: #efefef } .quiet { fill: #9c9c9c } .surface { fill: #191919 } .mark { fill: #338ced } .rest { fill: #454545 } .line { stroke: #333333 }
  }
</style>
<rect class="surface" width="${WIDTH}" height="${height}" rx="8"/>
${[text(24, 34, title, "title"), text(24, 56, subtitle, "quiet"), ...body].join("\n")}
</svg>
`);
}

interface Score { id: string; passages: { hit: number; total: number }; returned: { facts: number; passages: number } }
const results = join(root, "evaluation", "results");
const newest = readdirSync(results).filter((name) => name.endsWith("-dev-none.json")).sort().at(-1);
if (!newest) throw new Error("No saved run without a model. Run: npm run evaluate -- --model none");
const { scores } = JSON.parse(readFileSync(join(results, newest), "utf8")) as { scores: Score[] };
const withQuotes = scores.filter((s) => s.passages.total > 0);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const found = sum(withQuotes.map((s) => s.passages.hit));
const expected = sum(withQuotes.map((s) => s.passages.total));
const average = (sum(withQuotes.map((s) => s.returned.passages)) / withQuotes.length).toFixed(1);

const approaches = [...searchAlone, ["Graph links, then search (the app)", found] as const];
save("retrieval", "Following graph links finds quotes that search misses",
  `Expected quotes found, of ${expected}. Search returns 12 passages per question, the app ${average} on average.`,
  approaches.map(([name, value]) => `${name}: ${value} of ${expected}`).join(". "), 232,
  approaches.flatMap(([name, value], i) => {
    const y = 80 + i * 36;
    const width = (value / expected) * 420;
    return [text(250, y + 14, name, "", "end"), bar(262, y, width, value === found ? "mark" : "rest"), text(270 + width, y + 14, value, "strong")];
  }));

save("quotes-by-question", "Two questions account for every missed quote",
  "Expected quotes per question. Each square is one quote.",
  withQuotes.map((s) => `${s.id}: ${s.passages.hit} of ${s.passages.total}`).join(". "), 92 + withQuotes.length * 28 + 34,
  [
    ...withQuotes.flatMap(({ id, passages: { hit, total } }, i) => {
      const y = 78 + i * 28;
      return [
        text(64, y + 14, id, "", "end"),
        ...Array.from({ length: total }, (_, n) => `<rect class="${n < hit ? "mark" : "rest"}" x="${78 + n * 24}" y="${y}" width="20" height="18" rx="3"/>`),
        text(86 + total * 24, y + 14, hit === total ? "all found" : `${total - hit} missed`, "quiet"),
      ];
    }),
    `<rect class="mark" x="78" y="${90 + withQuotes.length * 28}" width="12" height="12" rx="3"/>`, text(96, 101 + withQuotes.length * 28, "Found", "quiet"),
    `<rect class="rest" x="152" y="${90 + withQuotes.length * 28}" width="12" height="12" rx="3"/>`, text(170, 101 + withQuotes.length * 28, "Missed", "quiet"),
  ]);

const rows: [string, RiskKind[]][] = [
  ["Lien on the parcel", ["lien"]], ["Lien on an affiliate of the owner", ["affiliate_lien"]], ["Lien that matches by name only", ["possible_lien"]],
  ["Sources disagree", ["conflict"]], ["Recorded covenant", ["covenant"]], ["Work not shown as finished", ["unfinished_work"]],
  ["Use prohibited by zoning", ["prohibited_use"]], ["Use needs an approval", ["conditional_use"]], ["Document missing", ["missing_document"]],
  ["Sentence the app could not interpret", ["unread"]],
];
const workbench = await createWorkbench({ dataDir: join(root, "data"), model: null, embedder: null });
const parcels = workbench.risks();
const column = (i: number) => 330 + i * 74;
save("risks-by-parcel", "Every parcel has something to check before anyone asks",
  "Found by code at startup, without AI. As of 2026-12-01.",
  parcels.map((p) => `${p.parcel.label}: ${p.risks.length} items`).join(". "), 108 + rows.length * 30 + 36,
  [
    ...parcels.map((p, i) => text(column(i), 92, p.parcel.label.replace(/ \(.*/, ""), "strong", "middle")),
    ...rows.flatMap(([name, kinds], r) => {
      const y = 122 + r * 30;
      return [
        `<line class="line" x1="24" x2="${WIDTH - 24}" y1="${y - 19}" y2="${y - 19}"/>`, text(24, y, name),
        ...parcels.flatMap((p, i) => (p.risks.some((risk) => kinds.includes(risk.kind)) ? [`<circle class="mark" cx="${column(i)}" cy="${y - 4}" r="7"/>`] : [])),
      ];
    }),
    `<line class="line" x1="24" x2="${WIDTH - 24}" y1="${103 + rows.length * 30}" y2="${103 + rows.length * 30}"/>`,
    text(24, 123 + rows.length * 30, "Items to check", "strong"),
    ...parcels.map((p, i) => text(column(i), 123 + rows.length * 30, p.risks.length, "strong", "middle")),
  ]);
