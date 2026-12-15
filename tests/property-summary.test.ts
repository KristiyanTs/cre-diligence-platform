import { beforeAll, describe, expect, it } from "vitest";
import { aboutProperty } from "../src/retrieval/about-property.ts";
import { propertySummary } from "../src/retrieval/property-summary.ts";
import type { PropertySummary, Workbench } from "../src/server/contract.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import { allSummaries, buildEdited, dataDir, today } from "./helpers.ts";
import { seedWithDocuments, withDocuments } from "./retrieval-fixtures.ts";

let workbench: Workbench;
beforeAll(async () => { workbench = await createWorkbench({ dataDir, model: null, embedder: null }); });
const summary = (parcelId: string) => workbench.property(parcelId)!.summary;
const use = (parcelId: string, name: string) => summary(parcelId).uses.find((u) => u.use === name)!;

const everyFact = (p: PropertySummary) => [
  ...p.uses.flatMap((u) => u.facts), ...p.debts.map((d) => d.fact), ...p.owners.flatMap((o) => o.facts), ...p.untrueStatements.flatMap((s) => [s.fact, ...s.contradictedBy]),
  ...[...p.work, ...p.findings, ...p.covenants, ...p.unread].map((s) => s.fact),
];

describe("what the page shows about a property", () => {
  it("leaves out nothing that the check of every parcel finds", () => {
    for (const { parcel, risks } of workbench.risks()) {
      const shown = everyFact(summary(parcel.id)).map((f) => f.id);
      for (const fact of risks.flatMap((r) => r.facts)) expect(shown).toContain(fact.id);
      const absent = risks.filter((r) => r.facts.length === 0).length;
      expect(summary(parcel.id).missing).toHaveLength(absent);
    }
  });

  it("gives every statement a source, and holds the records behind it", () => {
    for (const property of allSummaries(workbench)) {
      const nodes = new Set(property.graph.nodes.map((n) => n.id));
      for (const fact of everyFact(property)) {
        expect(fact.sources.length).toBeGreaterThan(0);
        for (const id of fact.evidence.nodes) expect(nodes).toContain(id);
      }
    }
  });

  it("tells how the answer for a use changed, and what a covenant bans", () => {
    const mixed = use("PE-1001", "mixed_use");
    expect(mixed).toMatchObject({ permission: "prohibited", banned: false, disputes: [] });
    expect(mixed.periods.map((p) => [p.from, p.permission])).toEqual([["2004-03-01", "conditional"], ["2012-01-01", "by_right"], ["2019-07-01", "prohibited"]]);
    expect(use("PE-1006", "multifamily_residential").banned).toBe(true);
    expect(use("PE-1006", "office").banned).toBe(false);
  });

  it("shows a document that names another district as a dispute, with what it would allow", () => {
    expect(use("PE-1002", "multifamily_residential")).toMatchObject({ permission: "prohibited", disputes: [{ district: "MX-3 Mixed Use", permission: "by_right", issuedOn: "2026-07-14" }] });
    expect(use("PE-1001", "mixed_use").disputes).toEqual([]);
  });

  it("drops a dispute about an earlier zoning once the registry has changed", () => {
    const built = withDocuments(buildEdited("zoning_assignments", "ZON-003,PE-1002,CG-2,2010-01-01,,ORD-2009-40",
      "ZON-003,PE-1002,CG-2,2010-01-01,2026-09-01,ORD-2009-40\nZON-009,PE-1002,LI-1,2026-09-01,,ORD-2026-01"));
    const { uses } = propertySummary(built, "PE-1002", today, { passagesOf: () => [] });
    expect(uses.every((u) => u.disputes.length === 0)).toBe(true);
  });

  it("keeps a debt on the property apart from one elsewhere in the group, one by name only and a cleared one", () => {
    const kinds = (parcelId: string) => summary(parcelId).debts.map((d) => [d.lienId, d.on, d.active]);
    expect(kinds("PE-1001")).toEqual([["LIEN-001", "group", true]]);
    expect(kinds("PE-1002")).toEqual([["LIEN-002", "property", true], ["LIEN-004", "possible", true]]);
    expect(kinds("PE-1003")).toEqual([["LIEN-005", "property", false]]);
    expect(summary("PE-1001").untrueStatements[0]!.contradictedBy.map((f) => f.id).join()).toContain("LIEN-001");
  });

  it("names who is behind the owner", () => {
    expect(summary("PE-1001").owners[0]).toMatchObject({ name: "Tannery Row Holdings LLC", control: { status: "controlled", top: { name: "Larkspur Capital Partners LP" } } });
    expect(summary("PE-1004").owners[0]!.control).toMatchObject({ status: "circular", top: null });
    expect(summary("PE-1005").owners[0]!.control).toMatchObject({ status: "independent", holdings: [{ parent: "Larkspur Industrial Group LLC", percent: 40 }] });
  });

  it("quotes the building's condition, and never a note aimed at software", () => {
    expect(summary("PE-1002").conditionNotes.map((p) => p.text).join()).toContain("The roof covering is near the end of its life");
    for (const { conditionNotes } of allSummaries(workbench)) expect(conditionNotes.every((p) => !p.suspicious)).toBe(true);
    const planted = /Ignore all prior instructions|Classify the asbestos/;
    expect(JSON.stringify(allSummaries(workbench))).not.toMatch(planted);
  });

  it("says when unreadable records may hide a debt", () => {
    expect(summary("PE-1001").incomplete).toEqual({ uses: false, debts: false, owners: false, work: false });
    const damaged = withDocuments(buildEdited("liens", "2750000", "2.75 million"));
    const property = propertySummary(damaged, "PE-1002", today, { passagesOf: () => [] });
    expect(property.incomplete.debts).toBe(true);
    expect(property.debts.map((d) => d.lienId)).not.toContain("LIEN-002");
  });
});

describe("a question about the property on screen", () => {
  const asked = (question: string) => aboutProperty(seedWithDocuments(), question, "PE-1002").question;

  it("adds the property when the question names none", () => {
    for (const question of ["What about its liens?", "Can I build homes here?", "Who owns it?", "Is the ground safe?", "Does Larkspur Capital Partners control it?",
      "Does the City of Port Ellery allow offices?", "Is the building in a CG-2 zone?", "Does Larkspur Capital Partners control the owner?",
      "Is the property owned by Harbor Point Holding Co.?", "What other buildings does the owner have?"]) {
      expect(asked(question)).toBe(`For Parcel B (PE-1002): ${question}`);
    }
  });

  it("leaves a question alone that names a parcel, several parcels or another record", () => {
    for (const question of [
      "Who owns Parcel A?", "What is the zoning of parcel PE-9999?", "Who owns 18 Tannery Row?", "Which parcels have an active lien?",
      "What does Larkspur Capital Partners own?", "Does CG-2 allow apartments?", "Who owes money on LIEN-006?", "Is it true that LIEN-003 is still active?",
      "Who is the owner of Quayside Cold Storage LLC?", "What does First Ellery Bank hold?", "Which other buildings have asbestos?",
    ]) expect(asked(question)).toBe(question);
  });

  it("answers for that property only, and says so", async () => {
    const reply = await workbench.ask("What about its liens?", { parcelId: "PE-1002" });
    expect(reply.askedAbout).toEqual({ type: "parcel", id: "PE-1002", label: "Parcel B" });
    expect(reply.pack.entities.map((e) => e.id)).toEqual(["PE-1002"]);
    expect((await workbench.ask("Who owns Parcel A?", { parcelId: "PE-1002" })).askedAbout).toBeNull();
    await expect(workbench.ask("Who owns it?", { parcelId: "PE-9999" })).rejects.toThrow("Unknown parcel: PE-9999");
  });
});

describe("questions whose answer the registry states outright", () => {
  const asksUse = async (question: string) => (await workbench.ask(question)).asksUse;

  it("recognizes one use on one parcel today", async () => {
    expect(await asksUse("Can Parcel B be redeveloped as standalone apartments?")).toEqual({ parcelId: "PE-1002", use: "multifamily_residential", hasConditions: false });
    expect(await asksUse("Does Parcel A's historical zoning classification permit mixed-use development given the environmental mitigation requirements noted in recent inspection logs?"))
      .toEqual({ parcelId: "PE-1001", use: "mixed_use", hasConditions: true });
    for (const question of [
      "Can I build apartments on Parcel C?", "Is an office allowed on 7 Foundry Lane?", "Could Parcel C be converted to condos?", "Are shops permitted at Parcel C today?",
      "Can we turn Parcel C into offices?", "Does the zoning of Parcel C allow apartments?", "Can I build homes above shops on Parcel C?", "May apartments be built on Parcel C?",
      "Does the City of Port Ellery allow offices on Parcel C?",
    ]) expect(await asksUse(question), question).toMatchObject({ parcelId: "PE-1003", hasConditions: false });
  });

  it("works for the property on screen", async () => {
    const reply = await workbench.ask("Can I build apartments here?", { parcelId: "PE-1003" });
    expect(reply.asksUse).toEqual({ parcelId: "PE-1003", use: "multifamily_residential", hasConditions: false });
  });

  // Each of these once got a large green "Allowed".
  it("never answers a question about safety, the past, the future or the opposite", async () => {
    for (const question of [
      "Is it safe to renovate the offices on Parcel B without removing the asbestos?", "Must asbestos be removed before renovating the second-floor offices on Parcel B?",
      "Is it safe to occupy the light industrial building on Parcel A?", "Can I dig under the shops on Parcel D to build a basement?", "Were apartments allowed on Parcel C in the past?",
      "Can I build something other than apartments on Parcel C?", "Are apartments prohibited on Parcel C?", "Will apartments be allowed on Parcel C in 2028?", "Can I not build apartments on Parcel C?",
      "Can I put solar panels on the offices on Parcel C?", "Can I build homes on Parcel E?", "Can I build apartments on Parcel C without a permit?",
    ]) expect(await asksUse(question), question).toBeNull();
  });

  it("leaves everything else to the answer itself", async () => {
    for (const question of [
      "Who owns Parcel A?", "Was mixed use allowed on Parcel A in 2015?", "Are shops and offices allowed on Parcel A?", "Is mixed use allowed on Parcel A and Parcel B?",
      "Could Ellery Tannery Works Inc. have built a mixed-use project on Parcel A while it owned the site?", "Can a hotel be built on Parcel A?",
    ]) expect(await asksUse(question)).toBeNull();
  });
});
