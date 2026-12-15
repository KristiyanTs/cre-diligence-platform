import { appendFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AnthropicModel } from "../src/llm/anthropic-model.ts";
import type { LanguageModel } from "../src/llm/language-model.ts";
import { RecordedModel } from "../src/llm/recorded-model.ts";
import { chooseModel } from "../src/server/choose-model.ts";
import type { Workbench } from "../src/server/contract.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import { dataDir } from "./helpers.ts";

// The real data through every step except the model and the vectors.

let workbench: Workbench;
beforeAll(async () => { workbench = await createWorkbench({ dataDir, model: null, embedder: null }); });

const quotes = (passages: { text: string }[]) => passages.map((p) => p.text.replace(/\s+/g, " ")).join("\n");

describe("the joined pipeline", () => {
  it("loads all seed data without problems", () => {
    expect(workbench.status()).toEqual({
      mode: "no_model", model: null, search: "keyword_only", asOf: "2026-12-01", issues: [],
      counts: { parcels: 6, companies: expect.any(Number), liens: expect.any(Number), documents: 11, chunks: 81 },
    });
  });

  it("finds the sentence that states a repair, which search alone ranks too low", async () => {
    const { pack } = await workbench.ask("Has the asbestos at Parcel B been dealt with?");
    expect(quotes(pack.passages)).toContain("The tile must be removed by a licensed contractor before demolition or renovation of the second floor.");
    expect(pack.passages[0]!.matchedBy).toContain("graph");
  });

  it("puts the passage behind every quoted fact in the pack, each once, with its issuer", async () => {
    const { pack } = await workbench.ask("Has the asbestos at Parcel B been dealt with?");
    const ids = pack.passages.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    const quoted = pack.facts.flatMap((f) => f.sources).flatMap((s) => (s.kind === "document" ? [s.quote.replace(/\s+/g, " ")] : []));
    expect(quoted.length).toBeGreaterThan(0);
    for (const quote of quoted) expect(quotes(pack.passages)).toContain(quote);
    expect(pack.passages[0]).toMatchObject({ docId: "inspection-PE-1002-2026", issuer: "Northgate Site Assessment" });
  });

  it("covers every parcel with required work, and adds no zoning conflict to a question about inspections", async () => {
    const { pack } = await workbench.ask("Which of our inspection reports call for work that has to happen before a building is occupied, renovated or excavated?");
    const parcels = pack.passages.filter((p) => p.matchedBy.includes("graph")).map((p) => p.parcelId);
    expect(parcels).toEqual(expect.arrayContaining(["PE-1001", "PE-1002", "PE-1004"]));
    expect(pack.conflicts).toEqual([]);
  });

  it("answers for the time a company owned the parcel, not for today", async () => {
    const { pack } = await workbench.ask("Could Ellery Tannery Works Inc. have built a mixed-use project on Parcel A while it owned the site?");
    expect(pack).toMatchObject({ route: "graph", asOf: "2018-05-31" });
    expect(pack.facts.map((f) => f.text).join("\n")).toContain("As of 2018-05-31, under the registry's CG-2 zoning of Parcel A (PE-1001), mixed use is");
  });

  it("separates a conflict nobody can settle from a statement the registry refutes", async () => {
    expect((await workbench.ask("Can Parcel B be redeveloped as standalone apartments?")).status).toBe("conflict");
    const refuted = await workbench.ask("Is the owner's statement about liens in Parcel A's zoning disclosure accurate?");
    expect(refuted.pack.conflicts).toMatchObject([{ unresolved: false }]);
  });

  it("never calls the model when no evidence could help", async () => {
    const model: LanguageModel = { generate: () => { throw new Error("called"); } };
    const strict = await createWorkbench({ dataDir, model, embedder: null });
    for (const [question, status] of [
      ["What is the zoning of parcel PE-9999?", "not_found"],
      ["Is mixed-use development allowed?", "needs_clarification"],
      ["What environmental mitigation does Parcel E need?", "insufficient_evidence"],
    ] as const) {
      expect(await strict.ask(question)).toMatchObject({ status, mode: null, claims: [], error: null });
    }
  });

  it("shows the evidence when no answer was recorded, without calling it an error", async () => {
    const recorded = await createWorkbench({ dataDir, model: new RecordedModel({}, "any"), embedder: null });
    expect(await recorded.ask("Who owns Parcel A?")).toMatchObject({ status: "answered", mode: { kind: "no_model" }, error: null });
  });

  it("puts every record behind the facts on the map", async () => {
    const { graph, pack } = await workbench.ask("Which liens are recorded against the owner of Parcel B?");
    const ids = new Set(graph.nodes.map((n) => n.id));
    expect(pack.facts.flatMap((f) => f.evidence.nodes).filter((id) => !ids.has(id))).toEqual([]);
    expect(graph.edges.length).toBeGreaterThan(0);
  });

  it("rejects a date that does not exist", async () => {
    await expect(workbench.ask("Who owns Parcel A?", { asOf: "2026-02-30" })).rejects.toThrow("Not a valid date");
  });

  it("rejects a chosen date after the registry extract, and explains one before it", async () => {
    await expect(workbench.ask("What liens does Parcel B have?", { asOf: "2031-01-01" })).rejects.toThrow("The records end on 2026-12-01.");
    const { pack } = await workbench.ask("How was Parcel A zoned on 1 July 2019?", { asOf: "2010-01-01" });
    expect(pack.asOf).toBe("2019-07-01");
    expect(pack.routeReason).toContain("The chosen date, 2010-01-01, was not used");
  });
});

describe("a damaged data folder", () => {
  const dir = mkdtempSync(join(tmpdir(), "workbench-"));
  afterAll(() => rmSync(dir, { recursive: true }));

  it("reports an unreadable PDF and answers from the rest", async () => {
    cpSync(dataDir, dir, { recursive: true });
    writeFileSync(join(dir, "documents", "inspection-PE-1002-2026.pdf"), "not a pdf");
    const damaged = await createWorkbench({ dataDir: dir, model: null, embedder: null });
    expect(damaged.status().issues).toMatchObject([{ file: "documents" }]);
    expect(damaged.status().counts.documents).toBe(10);
    const { pack } = await damaged.ask("Has the asbestos at Parcel B been dealt with?");
    expect(pack.warnings.join(" ")).toContain("may be incomplete");
  });

  it("warns about a lien recorded after the extract instead of hiding it", async () => {
    cpSync(dataDir, dir, { recursive: true });
    appendFileSync(join(dir, "registries", "liens.csv"), "LIEN-900,judgment,Test Bank,C-003,Foundry Lane Owner LLC,PE-1003,900000,active,2026-12-05,,INS-9\n");
    const { pack } = await (await createWorkbench({ dataDir: dir, model: null, embedder: null })).ask("Does Parcel C have any active liens?");
    expect(pack.warnings).toContainEqual(expect.stringContaining("(LIEN-900): dated 2026-12-05, after the registry extract"));
  });

  it("warns when claims extracted earlier do not cover a document", async () => {
    cpSync(dataDir, dir, { recursive: true });
    writeFileSync(join(dir, "model-claims.json"), "[]");
    const stale = await createWorkbench({ dataDir: dir, model: null, embedder: null });
    expect(stale.status().issues.filter((i) => i.message.includes("not in model-claims.json"))).toHaveLength(9);
    expect((await stale.ask("What is Parcel B zoned?")).pack.conflicts).toHaveLength(1);
  });
});

describe("choosing how to answer", () => {
  const live = { model: "claude-test" } as AnthropicModel;
  const recordings = { key: { promptId: "p", model: "m", recordedAt: "2026-12-12T00:00:00.000Z", value: {} } };
  const choose = (env: Record<string, string>, saved = {}) => chooseModel(env as unknown as NodeJS.ProcessEnv, saved, () => live).mode.kind;

  it.each([
    ["a key", { ANTHROPIC_API_KEY: "x" }, recordings, "live"],
    ["an OpenRouter key", { OPENROUTER_API_KEY: "x" }, recordings, "live"],
    ["recordings only", {}, recordings, "recorded"],
    ["nothing", {}, {}, "no_model"],
    ["an empty key", { ANTHROPIC_API_KEY: "" }, {}, "no_model"],
    ["a key, but recorded asked for", { ANTHROPIC_API_KEY: "x", ANSWER_MODE: "recorded" }, recordings, "recorded"],
    ["a sign-in without a key", { ANSWER_MODE: "live" }, {}, "live"],
  ])("with %s", (_name, env, saved, expected) => {
    expect(choose(env, saved)).toBe(expected);
  });

  it("replays saved answers first when asked to", () => {
    const { model, mode } = chooseModel({ OPENROUTER_API_KEY: "x", SAVED_ANSWERS_FIRST: "true" } as unknown as NodeJS.ProcessEnv, recordings, () => live);
    expect(mode.kind).toBe("live");
    expect(model?.constructor.name).toBe("SavedFirstModel");
    expect(chooseModel({ ANSWER_MODE: "recorded", ANTHROPIC_MODEL: "claude-haiku-5-5", SAVED_ANSWERS_MODEL: "claude-opus-5-5" } as unknown as NodeJS.ProcessEnv, recordings).mode.model).toBe("claude-opus-5-5");
  });

  it("rejects an unknown mode", () => expect(() => choose({ ANSWER_MODE: "Live" })).toThrow("ANSWER_MODE must be one of"));
});
