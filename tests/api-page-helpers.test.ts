import { describe, expect, it } from "vitest";
import { findQuote } from "../src/components/find-quote.ts";
import { arrangeAnswer } from "../src/components/arrange-answer.ts";
import { recordFields } from "../src/components/record-fields.ts";
import { edgeSentence, isPartial, issuePlace, registryPlace, statusLabel } from "../src/components/wording.ts";
import type { Claim, Conflict, Fact, GraphView, ModelFailure, Passage } from "../src/server/contract.ts";

describe("findQuote", () => {
  const page = "The tile must be\nremoved (all). Later: removed (all).";

  it("finds a quote across a line break", () => {
    expect(findQuote(page, "must be removed")).toEqual({ start: 9, end: 24 });
  });
  it("treats brackets and dots as plain text", () => {
    expect(findQuote(page, "removed (all).")).toEqual({ start: 17, end: 31 });
    expect(findQuote(page, "removed .all..")).toBeNull();
  });
  it("starts from the given position", () => {
    expect(findQuote(page, "removed (all).", 18)).toEqual({ start: 39, end: 53 });
  });
  it("returns null for text that is not there, and for an empty quote", () => {
    expect(findQuote(page, "must not be removed")).toBeNull();
    expect(findQuote(page, "  ")).toBeNull();
  });
});

describe("wording", () => {
  it("names the file and row of a source", () => {
    expect(registryPlace({ kind: "registry", file: "liens", row: 2, recordId: "LIEN-001" })).toBe("liens.csv, line 2, record LIEN-001");
    expect(registryPlace({ kind: "registry", file: "companies", row: 5, recordId: "C-005" })).toBe("companies.json, entry 5, record C-005");
  });
  it("does not call a bare list of evidence an answer", () => {
    expect(statusLabel({ status: "answered", mode: { kind: "no_model" }, error: null })).toBe("Evidence listed, no conclusion");
    expect(statusLabel({ status: "answered", mode: { kind: "live", model: "m" }, error: null })).toBe("Answered");
    expect(statusLabel({ status: "conflict", mode: { kind: "no_model" }, error: null })).toBe("Sources disagree");
  });
  it("names the place of a load issue", () => {
    expect(issuePlace({ file: "liens", row: 0, recordId: null, message: "" })).toBe("liens.csv, whole file");
    expect(issuePlace({ file: "documents", row: 2, recordId: "DC-1", message: "" })).toBe("Documents, page 2");
  });
  it("says who owns whom, and for how long", () => {
    const names: Record<string, string> = { "company:1": "Parent LP", "company:2": "Child LLC" };
    const sentence = edgeSentence({
      id: "holds:1", from: "company:1", to: "company:2", type: "PARENT_OF", percent: 40, validFrom: "2020-01-10", validTo: "2021-02-01",
      source: { kind: "registry", file: "company_relationships", row: 2, recordId: "R-1" },
    }, (id) => names[id] ?? "?");
    expect(sentence).toBe("Parent LP owns 40% of Child LLC (from Jan 10, 2020, ended Feb 1, 2021)");
  });
  it("does not call an answer complete when a later AI step failed", () => {
    const error: ModelFailure = { reason: "timeout", message: "" };
    const mode = { kind: "live", model: "m" } as const;
    expect(statusLabel({ status: "answered", mode, error })).toBe("Partly answered");
    expect(statusLabel({ status: "conflict", mode, error })).toBe("Sources disagree");
    expect(isPartial({ status: "conflict", mode, error })).toBe(true);
    expect(isPartial({ status: "answered", mode: { kind: "no_model" }, error })).toBe(false);
  });
});

const lienSource = { kind: "registry", file: "liens", row: 7, recordId: "LIEN-006" } as const;
const ruleSource = { kind: "registry", file: "permitted_uses", row: 1, recordId: "USE-1" } as const;
const lienNode = (id: string, releasedDate: string | null): GraphView["nodes"][number] => ({
  id, type: "lien", label: "tax lien, City", source: lienSource, lienType: "tax", holder: "City", amountUsd: 128400,
  recordedDate: "2025-11-03", releasedDate, instrumentRef: "INS-1",
});
const permits = (id: string, permission: "by_right" | "prohibited"): GraphView["edges"][number] => ({
  id, from: "district:LI-1", to: "use:office", type: "PERMITS", permission, ordinanceRef: "ORD-1", validFrom: "2004-03-01", validTo: null, source: ruleSource,
});
const graph: GraphView = {
  nodes: [
    lienNode("lien:LIEN-006", null), lienNode("lien:OLD", "2020-01-01"),
    { id: "company:C-1", type: "company", label: "Debtor LLC", status: "active", officers: [], source: { kind: "registry", file: "companies", row: 1, recordId: "C-1" } },
    { id: "claim:c1", type: "claim", label: "covenant", source: null, claim: {
      id: "c1", docId: "d", page: 1, parcelId: "PE-1", quote: "No housing.", method: "rule", kind: "covenant", instrumentRef: "I-1", prohibitedUses: [],
    } },
  ],
  edges: [
    { id: "debtor:1", from: "lien:LIEN-006", to: "company:C-1", type: "DEBTOR", source: lienSource },
    permits("permits:yes", "by_right"), permits("permits:no", "prohibited"),
  ],
};
const fact = (id: string, key: boolean, nodes: string[] = [], edges: string[] = []): Fact => ({ id, text: id, key, evidence: { nodes, edges }, sources: [] });
const passage = (id: string, matchedBy: Passage["matchedBy"], suspicious = false): Passage => ({
  id, docId: "d", parcelId: null, page: 1, start: 0, end: 1, heading: "", text: "", documentTitle: "", issuer: "", issuedOn: "2026-01-01", matchedBy, suspicious,
});
const claim = (main: boolean, ...ids: string[]): Claim => ({ main, text: "", citations: ids.map((id) => ({ id, quote: null })) });
const conflict = (...ids: string[]): Conflict => ({ topic: "", unresolved: true, positions: ids.map((id) => ({ text: "", citationIds: [id] })) });

describe("arrangeAnswer", () => {
  const facts = [
    fact("zoning:1", false), fact("owner:1", false),
    fact("permission:yes", true, [], ["permits:yes"]), fact("claim:c1", true, ["claim:c1"]), fact("permission:no", true, [], ["permits:no"]),
    fact("lien:old", true, ["lien:OLD"]), fact("lien:new", true, ["lien:LIEN-006"]), fact("unexpected-kind", true),
  ];
  const passages = [passage("p1", ["graph"]), passage("p2", ["keyword"]), passage("p3", ["keyword"], true)];
  const arrange = (claims: Claim[], conflicts: Conflict[] = []) =>
    arrangeAnswer({ claims, graph, pack: { asOf: "2026-12-01", facts, passages, conflicts } });
  const ids = (groups: { title: string; facts: Fact[] }[]) => groups.map((g) => [g.title, ...g.facts.map((f) => f.id)]);

  it("puts active liens and prohibitions first among the key facts, and drops none", () => {
    expect(ids(arrange([]).keyGroups)).toEqual([
      ["Liens", "lien:new", "lien:old"],
      ["Allowed and prohibited uses", "claim:c1", "permission:no", "permission:yes"],
      ["Other records", "unexpected-kind"],
    ]);
  });
  it("keeps a key fact that the AI cites, and moves one that a difference states", () => {
    expect(ids(arrange([claim(true, "lien:new")]).keyGroups)[0]).toEqual(["Liens", "lien:new", "lien:old"]);
    const moved = arrange([], [conflict("lien:new", "zoning:1")]);
    expect(ids(moved.keyGroups)[0]).toEqual(["Liens", "lien:old"]);
    expect(moved.keyFactsInConflicts).toBe(true);
  });
  it("leaves cited evidence out of the rest", () => {
    const { otherGroups, passages: rest } = arrange([claim(false, "zoning:1", "p2")]);
    expect(ids(otherGroups)).toEqual([["Ownership", "owner:1"]]);
    expect(rest.map((p) => p.id)).toEqual(["p1"]);
  });
  it("lists passages that no fact quotes first, and keeps text aimed at an AI apart even when cited", () => {
    const { suspicious, passages: rest } = arrange([claim(true, "p3")]);
    expect(rest.map((p) => p.id)).toEqual(["p2", "p1"]);
    expect(suspicious.map((p) => p.id)).toEqual(["p3"]);
  });
  it("numbers every source once, in the order it is read", () => {
    const { numbers } = arrange([claim(false, "zoning:1"), claim(true, "owner:1", "lien:new")], [conflict("permission:no")]);
    expect([...numbers]).toEqual([
      ["permission:no", 1], ["owner:1", 2], ["lien:new", 3], ["lien:old", 4], ["claim:c1", 5], ["permission:yes", 6],
      ["unexpected-kind", 7], ["zoning:1", 8], ["p3", 9], ["p2", 10], ["p1", 11],
    ]);
  });
});

describe("recordFields", () => {
  it("shows the fields of a lien record, with its debtor", () => {
    const evidence = { nodes: ["lien:LIEN-006", "company:C-1"], edges: ["debtor:1"] };
    expect(recordFields(lienSource, evidence, graph)).toEqual([
      ["Lien ID", "LIEN-006"], ["Kind", "tax"], ["Holder", "City"], ["Amount", "$128,400"], ["Recorded", "Nov 3, 2025"],
      ["Released", "No release on record"], ["Instrument", "INS-1"], ["Debtor", "Debtor LLC"],
    ]);
  });
  it("shows only the records behind the fact, even when others come from the same row", () => {
    const fields = recordFields(ruleSource, { nodes: [], edges: ["permits:no"] }, graph);
    expect(fields).toContainEqual(["Permission", "prohibited"]);
    expect(fields).not.toContainEqual(["Permission", "allowed by right"]);
  });
});
