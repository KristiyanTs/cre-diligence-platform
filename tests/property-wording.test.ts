import { beforeAll, describe, expect, it } from "vitest";
import { answerAboutUse, answerAsText, answerHeadline } from "../src/components/answer-headline.ts";
import { meanings, termsIn } from "../src/components/explained-text.tsx";
import {
  buildAdvice, buildAnswer, debtAnswer, debtDetail, debtLine, labelOfUse, ownerAnswer, problemsOf, verdictOnUse, workAnswer, workDetail,
} from "../src/components/property-wording.ts";
import { readPlace } from "../src/components/use-place.ts";
import { plainDates, sourceLabels } from "../src/components/wording.ts";
import type { DebtFinding, PropertySummary, QueryResponse, UseFinding, Workbench } from "../src/server/contract.ts";
import { createWorkbench } from "../src/server/create-workbench.ts";
import { allSummaries, dataDir } from "./helpers.ts";

// The short answers a buyer reads first. A wrong word here misleads more than a wrong detail further down.

let workbench: Workbench;
let all: PropertySummary[];
beforeAll(async () => {
  workbench = await createWorkbench({ dataDir, model: null, embedder: null });
  all = allSummaries(workbench);
});
const property = (letter: string, changes: Partial<PropertySummary> = {}) => ({ ...all.find((p) => p.parcel.label === `Parcel ${letter}`)!, ...changes });
const use = (letter: string, name: string) => property(letter).uses.find((u) => u.use === name)!;
const debt = (changes: Partial<DebtFinding>): DebtFinding => ({ ...property("B").debts[0]!, ...changes });

describe("one line per property", () => {
  it("names the most serious thing, and says when there is none", () => {
    expect(all.map((p) => [p.parcel.address, problemsOf(p)[0]?.text ?? null])).toEqual([
      ["18 Tannery Row", "Owner's statement is wrong"], ["40 Harbor Street", "$2.75M mortgage"], ["7 Foundry Lane", null],
      ["210 Gantry Avenue", "$128K unpaid tax"], ["3 Millrace Court", "No inspection report"], ["95 Signal Road", "$4.2M mortgage"],
    ]);
  });

  it("is never green while something is open, hidden or unreadable", () => {
    const clean = property("C");
    const open: Partial<PropertySummary>[] = [
      { debts: [debt({})] }, { debts: [debt({ on: "possible" })] }, { missing: ["inspection"] }, { owners: [] }, { owners: [...clean.owners, ...clean.owners] },
      { covenants: property("F").covenants }, { work: property("D").work }, { untrueStatements: property("A").untrueStatements }, { uses: property("B").uses },
      ...(["owners", "debts", "work"] as const).map((key) => ({ incomplete: { ...clean.incomplete, [key]: true } })),
    ];
    const [owner] = clean.owners;
    open.push(
      { owners: [{ ...owner!, companyStatus: "dissolved" }] }, { owners: [{ ...owner!, control: { ...owner!.control, status: "circular" } }] },
      ...(["contradictory", "no_rule"] as const).map((permission) => ({ uses: clean.uses.map((u) => ({ ...u, permission })) })),
    );
    expect(problemsOf(clean)).toEqual([]);
    for (const changes of open) expect(problemsOf({ ...clean, ...changes }), JSON.stringify(Object.keys(changes))).not.toEqual([]);
  });
});

describe("what can be built", () => {
  it("shows a conflict as open, without taking a side", () => {
    expect(labelOfUse(use("B", "multifamily_residential")).text).toBe("Sources disagree");
    expect(verdictOnUse(use("B", "multifamily_residential")).title).toBe("It's not clear yet");
    expect(buildAnswer(property("B"))).toEqual({ tone: "warn", text: "Apartments unclear" });
  });

  it("says that a rule changed, and what it was before", () => {
    expect(verdictOnUse(use("A", "mixed_use"))).toMatchObject({ title: "Not allowed anymore", text: "The rules for this property changed in 2019. Homes above shops were allowed before, but not now." });
  });

  it("lets a recorded ban win over the zone, even over a zone in dispute", () => {
    const allowed = use("D", "mixed_use");
    const banned: UseFinding = { ...allowed, banned: true, disputes: use("B", "multifamily_residential").disputes };
    expect(labelOfUse(allowed).text).toBe("Allowed");
    expect(labelOfUse(banned).text).toBe("Not allowed");
    expect(verdictOnUse(banned).text).toContain("A ban recorded against this property");
    expect(buildAdvice(property("F"))).toContain("recorded ban");
  });

  it("does not turn a missing rule into a no", () => {
    expect(verdictOnUse({ ...use("C", "retail"), permission: "no_rule", disputes: [] }).title).toBe("We can't tell");
  });
});

describe("records the app could not fully read", () => {
  const unread = (topic: PropertySummary["unread"][number]["topic"]) => ({ unread: [{ ...property("D").work[0]!, topic }] });
  const unsure = (why: UseFinding["unsure"]) => ({ uses: property("C").uses.map((u) => ({ ...u, unsure: why })) });

  it("shows no use as allowed under a restriction it could not interpret", () => {
    for (const why of ["restriction", "records"] as const) {
      const uses = unsure(why).uses;
      for (const finding of uses.filter((u) => u.permission !== "prohibited")) {
        expect(labelOfUse(finding)).toMatchObject({ tone: "warn", text: "Check first" });
        expect(verdictOnUse(finding).advice).not.toBeNull();
      }
      expect(buildAnswer(property("C", { uses })).tone).toBe("warn");
      expect(buildAdvice(property("C", { uses }))).not.toBeNull();
    }
    expect(labelOfUse({ ...use("A", "mixed_use"), unsure: "restriction" }).text).toBe("Not allowed");
  });

  it("does not call debts or work clear beside a statement it could not interpret", () => {
    expect(debtAnswer(property("E", unread("lien"))).tone).toBe("warn");
    expect(debtDetail(property("E", unread("lien"))).title).toBe("There may be a debt");
    expect(workAnswer(property("C", unread("work"))).tone).toBe("warn");
    // And a statement about debts does not make the repairs look uncertain.
    expect(workAnswer(property("C", unread("lien"))).tone).toBe("good");
  });

  it("calls a total a minimum when a debt could be missing", () => {
    const partly = property("D", { incomplete: { ...property("D").incomplete, debts: true } });
    expect(debtAnswer(partly).text).toBe("At least $128,400");
    expect(debtDetail(partly).title).toBe("At least $128,400 is owed");
  });
});

describe("what is owed", () => {
  it("counts only certain debts on the property", () => {
    expect(debtAnswer(property("B")).text).toBe("$2,750,000");
    expect(debtDetail(property("B")).advice).toContain("whether the other debt is the owner's");
    expect(debtAnswer(property("A")).text).toBe("Not on this one");
    expect(debtDetail(property("A")).advice).toContain("why their statement doesn't match");
  });

  it("never says no when records are missing", () => {
    const clean = property("E");
    expect(debtAnswer(clean).text).toBe("No");
    expect(debtAnswer({ ...clean, owners: [] }).text).toBe("We can't tell");
    expect(debtAnswer({ ...clean, incomplete: { ...clean.incomplete, debts: true } }).text).toBe("We can't tell");
    expect(debtAnswer({ ...clean, debts: [debt({ on: "former_owner" })] }).text).toBe("A past owner's debt");
  });

  it("says when only a name matches", () => {
    const possible = property("B").debts.find((d) => d.on === "possible")!;
    expect(debtLine(possible)).toBe("To Ellery Glazing Ltd. Owed by \"Harbour Point Holdings\". Only the name looks similar, so it may be another company. Recorded January 14, 2025.");
  });
});

describe("who owns it and what needs work", () => {
  it("separates no owner on record from a record that could not be read", () => {
    expect(ownerAnswer(property("A", { owners: [] })).text).toBe("No owner on record");
    expect(ownerAnswer(property("A", { owners: [], incomplete: { ...property("A").incomplete, owners: true } })).text).toBe("We can't tell");
  });

  it("names the work in everyday words and keeps its deadline", () => {
    expect(all.map((p) => workAnswer(p).text)).toEqual(["Yes, gas protection", "Yes, asbestos", "None found", "Yes, buried tank", "We can't tell", "Yes, a yearly check"]);
    expect(workDetail(property("A")).title).toBe("Yes, before anyone lives there");
    expect(workDetail(property("D")).text).toContain("Nothing on file shows that this was done since.");
  });
});

describe("several kinds of work", () => {
  const order = (quote: string, letter = "B") => ({ ...property(letter).work[0]!, quote });

  it("does not borrow a hazard from another part of the report", () => {
    expect(workAnswer(property("B", { work: [order("The north fence must be replaced before winter.")] })).text).toBe("Yes, see the report");
    expect(workDetail(property("B", { work: [order("The north fence must be replaced before winter.")] })).text).not.toContain("Asbestos");
  });

  it("names each kind, without mixing their deadlines", () => {
    const both = property("D", { work: [...property("D").work, ...property("A").work] });
    expect(workAnswer(both).text).toBe("Yes, buried tank and gas protection");
    expect(workDetail(both).title).not.toContain("digging");
    for (const part of ["An old tank", "harmful gas"]) expect(workDetail(both).text).toContain(part);
  });
});

describe("the answer to a question", () => {
  const ask = (question: string, letter: string, changes: Partial<QueryResponse> = {}) =>
    workbench.ask(question, { parcelId: property(letter).parcel.id }).then((r): QueryResponse => ({ ...r, ...changes }));
  const said = (text: string): Partial<QueryResponse> => ({ status: "answered", mode: { kind: "live", model: "m" }, claims: [{ main: true, text, citations: [] }] });
  const title = async (changes: Partial<QueryResponse>) => answerHeadline(await ask("Who owns it?", "B", changes), null);

  it("comes from the rules when the question is about one use", async () => {
    const response = await ask("Can Parcel B be redeveloped as standalone apartments?", "B", said("Yes, apartments are allowed."));
    const about = answerAboutUse(response, property("B"));
    expect(answerHeadline(response, about)).toMatchObject({ title: "It's not clear yet", fromAi: false });
  });

  it("opens with the AI's own first sentence, marked as such", async () => {
    expect(await title(said("Harbor Point Holding Co. owns it. It bought it in 2015."))).toMatchObject({ title: "Harbor Point Holding Co. owns it.", fromAi: true });
    expect(await title(said("Not fully. The owner leaves out a debt. More."))).toMatchObject({ title: "Not fully", text: "The owner leaves out a debt.", fromAi: true });
    expect(await title(said(`${"Very long ".repeat(30)}sentence.`))).toMatchObject({ title: "Here is what we found", text: expect.stringMatching(/^Very long/), fromAi: true });
  });

  it("does not put one building's answer above another's", async () => {
    const claims = ["Yes. Parcel C allows apartments by right.", "No. Parcel A prohibits apartments."].map((text) => ({ main: true, text, citations: [] }));
    expect(await title({ ...said(""), claims })).toMatchObject({ title: "Here is what we found", fromAi: false });
  });

  it("lets only a no settle a question with conditions", async () => {
    const asked = (letter: string) => answerAboutUse({ asksUse: { parcelId: property(letter).parcel.id, use: "mixed_use", hasConditions: true } }, property(letter));
    expect(asked("A")).not.toBeNull();
    expect(asked("D")).toBeNull();
  });

  it("does not promise an answer that isn't there", async () => {
    expect((await title({ status: "insufficient_evidence" })).title).toBe("We can't tell");
    expect((await title({ status: "model_error" })).title).toBe("Here is what the records say");
    expect((await title({})).title).toBe("Here is what the records say");
  });

  it("copies both sides of a disagreement, with the sources and the date", async () => {
    const question = "Can Parcel B be redeveloped as standalone apartments?";
    const response = await ask(question, "B");
    const text = answerAsText(question, answerHeadline(response, answerAboutUse(response, property("B"))), response);
    for (const part of [question, "It's not clear yet", "CG-2", "MX-3", "Zoning register, record ZON-003", "Municipal Zoning Disclosure, page 1", "Records as of December 1, 2026"]) expect(text).toContain(part);
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("small pieces", () => {
  it("writes dates in words, but leaves record numbers alone", () => {
    expect(plainDates("Recorded 2022-09-30 under ORD-2009-40.")).toBe("Recorded September 30, 2022 under ORD-2009-40.");
  });

  it("explains every underlined word", () => {
    expect(termsIn("Mixed-use zoning, liens and a sub-slab venting system")).toEqual(["mixed use", "zoning", "lien", "sub-slab venting system"]);
    for (const term of termsIn(Object.keys(meanings).join(". "))) expect(meanings).toHaveProperty([term]);
  });

  it("never gives two sources in a row the same name", () => {
    const { facts } = use("B", "multifamily_residential");
    const labels = sourceLabels([...facts, ...facts], property("B").graph);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("opens on the list, and survives a bad link", () => {
    expect(readPlace("#PE-1004/work")).toEqual({ parcelId: "PE-1004", topic: "work", answer: null });
    expect(readPlace("#PE-1004/answer-x1")).toMatchObject({ parcelId: "PE-1004", answer: "x1" });
    for (const hash of ["", "#", "#%E0%A4%A", "#/answer-x1"]) expect(readPlace(hash)).toBeNull();
  });
});
