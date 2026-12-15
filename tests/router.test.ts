import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { chooseAsOf, findDates } from "../src/retrieval/dates.ts";
import { findEntities } from "../src/retrieval/entities.ts";
import { routeQuestion } from "../src/retrieval/router.ts";
import { build, dataDir, seedFiles, today } from "./helpers.ts";

const seed = build(seedFiles());
const plan = (question: string) => routeQuestion(question, findEntities(seed, question));

describe("routing", () => {
  it.each([
    ["Who owns Parcel A?", "graph"],
    ["Which company controls the owner of Parcel D?", "graph"],
    ["Are there any judgments against the owner of 40 Harbor Street?", "graph"],
    ["How is Parcel C zoned today?", "graph"],
    ["Is Parcel C in CN-1?", "graph"],
    ["Does the zoning of Parcel C allow retail?", "graph"],
    ["What does Larkspur Industrial Group LLC have a stake in?", "graph"],
    ["What condition is the roof of Parcel C in?", "text"],
    ["Was asbestos found at Parcel B?", "text"],
    ["Has the cleanup of Parcel F been completed?", "text"],
    ["Can Parcel C be used for apartments?", "both"],
    ["Is retail permitted on Parcel D given the buried tank?", "both"],
    ["Can we build offices on PE-1005?", "both"],
    ["What does the zoning disclosure for Parcel B say?", "both"],
    ["Is there a covenant on Parcel F?", "both"],
    ["Summarize the liens and the soil results for Parcel D", "both"],
    ["What should worry us about Parcel E?", "both"],
    ["What is the zoning of PE-7777?", "none"],
    ["Who owns the property?", "none"],
    ["For Parcel A: What's the weather tomorrow?", "none"],
    ["For Parcel A: Should I buy it?", "both"],
  ])("%s -> %s", (question, route) => {
    expect(plan(question).route).toBe(route);
  });

  it("matches the answer key on its development questions", () => {
    const { questions } = JSON.parse(readFileSync(join(dataDir, "answer-key.json"), "utf8")) as { questions: { id: string; split: string; question: string; route: string }[] };
    const dev = questions.filter((q) => q.split === "dev");
    expect(dev).toHaveLength(15);
    expect(dev.map((q) => `${q.id} ${plan(q.question).route}`)).toEqual(dev.map((q) => `${q.id} ${q.route}`));
  });

  it("says what it can answer when asked about something else", () => {
    expect(plan("For Parcel A: What's the weather tomorrow?").clarification).toContain("property records and documents");
    expect(plan("Is the weather report in the inspection of Parcel B?").clarification).toBeNull();
  });

  it("gives a reason an analyst can read", () => {
    expect(plan("Who owns Parcel A?").reason).toBe("Asks about ownership, which the registries record.");
    expect(plan("Was asbestos found at Parcel B?").reason).toBe("Asks what inspections found, which only the documents record.");
    expect(plan("Can Parcel C be used for apartments?").reason)
      .toBe("Asks whether a use is allowed. Zoning rules are in the registry, and other restrictions may be in documents.");
    expect(plan("What should worry us about Parcel E?").reason)
      .toBe("Asks in general terms, so registry records and documents are both searched.");
  });

  it.each([
    "Is retail use allowed?", "Can we build apartments here?", "Who is the owner?",
    "Is the building contaminated?", "Does it have any liens?", "Which liens are recorded against the owner?", "Hello",
  ])("asks for a parcel: %s", (question) => {
    expect(plan(question)).toMatchObject({ route: "none", clarification: expect.stringContaining("Name it") });
  });

  it.each([
    ["Which parcels have an active lien?", "all", "graph"],
    ["Which inspection reports mention asbestos?", "all", "text"],
    ["Do any of the properties need environmental mitigation?", "all", "text"],
    ["Which parcel is zoned LI-1?", "all", "graph"],
    ["Is multifamily housing allowed in MX-3?", "rules", "graph"],
    ["What does First Ellery Bank hold a mortgage on?", "liens", "graph"],
    ["Which Parcel A liens are still active?", "named", "graph"],
    ["Compare the zoning of Parcel A and Parcel B", "named", "graph"],
  ])("%s -> scope %s", (question, scope, route) => {
    expect(plan(question)).toMatchObject({ scope, route, clarification: null });
  });

  it("looks for liens when asked whether title is clear", () => {
    expect(plan("Is title to Parcel B clean?").topics).toContain("lien");
    expect(plan("Is Parcel B free and clear?").topics).toContain("lien");
  });

  it.each([
    ["Is 95 Signal Road mortgaged?", "lien"], ["List what is recorded against the owner of Parcel B", "lien"],
    ["How big is Parcel A?", "property"], ["Which parcel has the largest lot?", "property"], ["What can go on Parcel F?", "permission"],
    ["Who was in charge of Quayside Cold Storage LLC?", "control"], ["What is Parcel D used for now?", "property"],
    ["Who are the directors of Quayside Cold Storage LLC?", "officer"], ["Who surveyed Parcel D?", "issuer"],
  ])("%s -> %s", (question, topic) => {
    expect(plan(question).topics).toContain(topic);
  });

  it("looks at everything for a parcel named on its own, and not for a subject the registries lack", () => {
    expect(plan("And Parcel C?")).toMatchObject({ route: "both", wantsEverything: true });
    expect(plan("Does Parcel B have an elevator?")).toMatchObject({ route: "text", wantsEverything: false });
    expect(plan("What rent does Parcel B bring in?")).toMatchObject({ notRecorded: ["rent"], wantsEverything: false });
  });

  it.each([
    "Can I put flats over the shops at Parcel E?", "Can we build apartments over retail at Parcel A?", "Residential over commercial at Parcel D, allowed?",
    "Could we put dwellings above shops on Parcel A?", "Can Parcel A be shops with housing above?",
  ])("reads homes over shops as mixed use: %s", (question) => {
    expect(plan(question).uses).toEqual(["mixed_use"]);
  });

  it("does not read two separate uses as mixed use", () => {
    expect(plan("Is retail or housing allowed on Parcel A?").uses).toEqual(["multifamily_residential", "retail"]);
  });

  it.each(["What do I need to do before closing on Parcel D?", "Should we bid on Parcel A?", "What can't we do with Parcel F?",
    "What's up with 18 Tannery Row?", "what is the story with Parcel B", "Is anything wrong with Parcel D?", "What's wrong with Parcel D?", "Give me the status of Parcel C"])("gives an overview for: %s", (question) => {
    expect(plan(question)).toMatchObject({ route: "both", wantsEverything: true });
  });

  it("recognizes the use asked about and does not stretch a category", () => {
    expect(plan("Can Parcel A be mixed-use with offices?").uses).toEqual(["mixed_use", "office"]);
    expect(plan("Can Parcel A be used for single-family homes?")).toMatchObject({ unsupportedUses: ["single-family"] });
    expect(plan("Can Parcel A become a hotel?")).toMatchObject({ uses: [], unsupportedUses: ["hotel"] });
  });
});

describe("dates in a question", () => {
  it.each([
    ["zoned on 2019-07-01?", "2019-07-01", "2019-07-01"],
    ["zoned on 30 June 2019?", "2019-06-30", "2019-06-30"],
    ["zoned on June 30th, 2019?", "2019-06-30", "2019-06-30"],
    ["zoned in February 2020?", "2020-02-01", "2020-02-29"],
    ["zoned in 2015?", "2015-01-01", "2015-12-31"],
    ["zoned as of 2015-03?", "2015-03-01", "2015-03-31"],
    ["its pre-2012 zoning", "2011-12-31", "2011-12-31"],
    ["zoned before July 2019?", "2019-06-30", "2019-06-30"],
  ])("%s", (question, from, to) => {
    expect(findDates(question, today).ranges).toMatchObject([{ from, to }]);
  });

  it.each([
    ["Since 2020, was it apartments?", "2020-01-01", "2026-12-01"],
    ["zoned after June 2019?", "2019-07-01", "2026-12-01"],
    ["owners from 2018 onwards", "2018-01-01", "2026-12-01"],
    ["owners from 2015 to 2019", "2015-01-01", "2019-12-31"],
    ["zoned two years ago?", "2024-12-01", "2024-12-01"],
    ["zoned eighteen months ago?", "2025-06-01", "2025-06-01"],
    ["zoned on 1 Jul 19?", "2019-07-01", "2019-07-01"],
    ["zoned in the 1990s?", "1990-01-01", "1999-12-31"],
    ["liens recorded last year", "2025-01-01", "2025-12-31"],
    ["liens in the past 12 months", "2025-12-01", "2026-12-01"],
    ["zoned in Q2 2019?", "2019-04-01", "2019-06-30"],
    ["owners until 2018", "2017-12-31", "2018-12-31"],
  ])("reads the words around a date: %s", (question, from, to) => {
    expect(findDates(question, today)).toMatchObject({ ranges: [{ from, to }], unclear: [] });
  });

  it("reads each of two dates that share a year", () => {
    expect(findDates("in June and July 2019", today).ranges.map((r) => r.from)).toEqual(["2019-06-01", "2019-07-01"]);
  });

  it.each(["a few years ago", "last summer", "in spring 2018", "the nineties", "in September"])("asks instead of ignoring a time it cannot place: %s", (text) => {
    const { ranges, unclear } = findDates(`Who owned Parcel A ${text}?`, today);
    expect(ranges).toEqual([]);
    expect(unclear).toHaveLength(1);
  });

  it.each(["Could it hold 2000 units?", "It may be sold", "the last inspection", "40 Harbor Street"])("sees no time in: %s", (question) => {
    expect(findDates(question, today)).toEqual({ ranges: [], documentYears: [], unclear: [] });
  });

  it("reads both ends of a span of years", () => {
    expect(findDates("owners 2015–2019", today).ranges).toMatchObject([{ from: "2015-01-01", to: "2019-12-31" }]);
  });

  it.each([
    "What did the 2026 inspection find?", "the inspection from 2026", "the 19 August 2026 soil gas report", "the report dated 2026-08-19",
  ])("treats the date of a document as its name: %s", (question) => {
    expect(findDates(question, today)).toEqual({ ranges: [], documentYears: ["2026"], unclear: [] });
  });

  it("ignores years inside references", () => {
    expect(findDates("Does ORD-2019-27 apply, per inspection-PE-1001-2026?", today)).toEqual({ ranges: [], documentYears: [], unclear: [] });
  });

  it.each(["31 June 2019", "2019-02-30", "06/07/2019"])("does not guess at %s", (text) => {
    expect(findDates(`Who owned it on ${text}?`, today)).toMatchObject({ ranges: [], unclear: [text] });
  });
});

describe("as-of date", () => {
  const choose = (question: string, chosen: string | null = null) => chooseAsOf(findDates(question, today).ranges, today, chosen);
  it("uses the default and says so", () => {
    expect(choose("Who owns Parcel A?")).toEqual({
      asOf: "2026-12-01", dates: ["2026-12-01"], reason: "As of 2026-12-01, the date of the registry extract, because the question names no date.", warnings: [],
    });
  });
  it("checks every date named and answers for the latest", () => {
    expect(choose("on 1 July 2019 and 30 June 2019")).toMatchObject({ asOf: "2019-07-01", dates: ["2019-06-30", "2019-07-01"], warnings: [] });
  });
  it("covers a whole year, but never past the records", () => {
    expect(choose("in 2018")).toMatchObject({ dates: ["2018-01-01", "2018-12-31"], warnings: [expect.stringContaining('"2018" is read as 2018-01-01 to 2018-12-31')] });
    expect(choose("in 2026")).toMatchObject({ dates: ["2026-01-01", "2026-12-01"] });
  });
  it("uses the date chosen on the page only when the question names none, and says which was used", () => {
    expect(choose("Who owns Parcel A?", "2010-01-01")).toEqual({
      asOf: "2010-01-01", dates: ["2010-01-01"], reason: "As of 2010-01-01, the date chosen on the page, because the question names no date.", warnings: [],
    });
    expect(choose("on 1 July 2019", "2010-01-01")).toEqual({
      asOf: "2019-07-01", dates: ["2019-07-01"], warnings: [],
      reason: 'As of 2019-07-01, taken from the question ("1 July 2019"). The chosen date, 2010-01-01, was not used, because the question names its own.',
    });
  });
  it("does not answer for the future", () => {
    expect(choose("in 2031")).toMatchObject({ asOf: today, dates: [today], warnings: [expect.stringContaining("The records do not cover it")] });
  });
});
