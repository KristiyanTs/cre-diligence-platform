import { expect, test, type Page } from "@playwright/test";
import { changeReplies, failedAnswer, parcelD, partialParcelD } from "./replies.ts";

// Runs against the real data and search, without a model. Answers that need one are changed in replies.ts.

const parcelDQuestion = "What liens and environmental findings should we know about for Parcel D?";
const controlQuestion = "Who owns Parcel A, and which company controls the owner?";

const answer = (page: Page) => page.getByRole("region", { name: "Answer" });
const title = (page: Page) => answer(page).getByRole("heading", { level: 1 });
const sheet = (page: Page) => page.getByRole("dialog");
const records = (page: Page) => page.getByRole("region", { name: "How the records connect" });
const box = (page: Page) => page.getByLabel(/^Ask something else about/);
const heading = (page: Page, address: string) => page.getByRole("heading", { level: 1, name: address });
const listed = (page: Page) => page.getByRole("list", { name: "Properties" }).getByRole("link");

/** Finds a property through the search, as a buyer would. */
async function open(page: Page, address: string) {
  const back = page.getByRole("button", { name: "Back to the list" });
  if (await back.isVisible()) await back.click();
  await page.getByRole("searchbox").fill(address);
  await page.keyboard.press("Enter");
  await expect(listed(page)).toHaveCount(1);
  await listed(page).click();
  await expect(heading(page, address)).toBeVisible();
}
const topic = (page: Page, question: string) => page.getByRole("group", { name: "Choose a question" }).getByRole("button", { name: new RegExp(question.replace("?", "\\?")) });

async function ask(page: Page, question: string) {
  await box(page).fill(question);
  await page.getByRole("button", { name: "Ask", exact: true }).click();
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => { throw error; });
  // Google's map is not part of these tests.
  await page.route("https://maps.google.com/**", (route) => route.fulfill({ contentType: "text/html", body: "map" }));
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
});

test("problems can be found without typing, and the list is as it was left", async ({ page }) => {
  const tile = page.getByRole("group", { name: "Show one kind of problem" }).getByRole("button", { name: /Owner unclear/ });
  await tile.click();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  const title = page.getByRole("heading", { name: /^Owner unclear: \d+$/ });
  await expect(title).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText(/^21 to 40 of/)).toBeVisible();
  const fifth = listed(page).nth(4);
  const address = (await fifth.locator("strong").first().textContent())!;
  await fifth.click();
  // Opens on the question the filter was about.
  await expect(heading(page, address)).toBeFocused();
  await expect(topic(page, "Who owns it?")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(title).toBeVisible();
  await expect(page.getByText(/^21 to 40 of/)).toBeVisible();
  await expect(fifth).toBeFocused();
  await expect(fifth).toBeInViewport();
  await page.getByRole("button", { name: "Show all" }).click();
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
});

test("the search suggests properties, opens one, and says when there is none", async ({ page }) => {
  const search = page.getByRole("searchbox");
  await search.fill("harbor point");
  const form = page.getByRole("search");
  await expect(form.getByRole("link")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(form.getByRole("link")).toHaveCount(0);
  await search.fill("linden");
  await expect(form.getByRole("link")).toHaveCount(5);
  await search.fill("zzz");
  await expect(form.getByText(/No property matches/)).toBeVisible();
  await page.getByRole("button", { name: "Show all properties" }).click();
  await expect(search).toHaveValue("");
  await search.fill("1002");
  await form.getByRole("link", { name: /40 Harbor Street/ }).click();
  await expect(heading(page, "40 Harbor Street")).toBeVisible();
});

test("a property shows where it is, with no key in the address of the map", async ({ page }) => {
  await open(page, "40 Harbor Street");
  const map = page.getByTitle("Map showing 40 Harbor Street");
  await expect(map).toHaveAttribute("src", /^https:\/\/maps\.google\.com\/maps\?q=39\.29876,-76\.60834&z=16&t=m&hl=en&output=embed$/);
  await page.getByRole("button", { name: "Satellite" }).click();
  await expect(map).toHaveAttribute("src", /&t=k&/);
  await expect(page.getByRole("link", { name: /^Open in Google Maps/ })).toHaveAttribute("href", /query=39\.29876,-76\.60834$/);
});

test("the animation can be paused, and is absent for readers who want no motion", async ({ page }) => {
  const moving = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === "running").length);
  await expect.poll(moving).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Pause the animation" }).click();
  await expect.poll(moving).toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.reload();
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
  expect(await moving()).toBe(0);
  await open(page, "40 Harbor Street");
});

test("a property without PDFs shows the text of its documents, and an unknown one a way back", async ({ page }) => {
  await page.goto("/#PE-1007/work");
  await expect(heading(page, "425 Willow Street")).toBeVisible();
  await page.getByText(/^Everything else the inspector found/).click();
  await page.getByRole("button", { name: /^Property Inspection Report/ }).last().click();
  await expect(sheet(page).locator("mark")).toBeVisible();
  await expect(sheet(page)).toContainText("Only the text of this document is on file.");
  await expect(sheet(page).getByRole("link")).toHaveCount(0);
  await page.goto("/#PE-9999/work");
  await expect(page.getByRole("alert").first()).toContainText("This property is not in the records.");
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
});

test("every property answers the four questions without typing", async ({ page }) => {
  await open(page, "7 Foundry Lane");
  await expect(heading(page, "7 Foundry Lane")).toBeVisible();
  await topic(page, "Is money owed on it?").click();
  await expect(page.getByRole("heading", { name: "Nothing is owed" })).toBeVisible();

  // The Back button undoes one step, and the list is one of them.
  await open(page, "18 Tannery Row");
  await page.goBack();
  await expect(listed(page)).toHaveCount(1);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Nothing is owed" })).toBeVisible();

  await open(page, "3 Millrace Court");
  await topic(page, "Does it need work?").click();
  await expect(page.getByText("There is no inspection report for this property, so we won't guess.")).toBeVisible();
  await page.reload();
  await expect(heading(page, "3 Millrace Court")).toBeVisible();
  await expect(topic(page, "Does it need work?")).toHaveAttribute("aria-pressed", "true");
});

test("a debt on the first screen opens its record", async ({ page }) => {
  await open(page, "18 Tannery Row");
  await topic(page, "Is money owed on it?").click();
  const proof = page.getByRole("button", { name: /^Debt register.*\$4,200,000 mortgage/ }).first();
  await proof.click();
  await expect(sheet(page)).toContainText("LIEN-001");
  await sheet(page).getByRole("button", { name: "Close" }).click();
  await expect(sheet(page)).toHaveCount(0);
  await expect(proof).toBeFocused();
  // Escape works too.
  await proof.click();
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toHaveCount(0);
  await expect(proof).toBeFocused();
});

test("a use shows both sides, the answer, the source page and the records behind it", async ({ page }) => {
  // On a new install the first question waits for the search model to download.
  test.setTimeout(120_000);
  await open(page, "40 Harbor Street");
  await topic(page, "What can I build?").click();
  await page.getByRole("button", { name: /^Apartment building/ }).click();
  await expect(sheet(page)).toContainText("Not allowed");
  await expect(sheet(page)).toContainText("Municipal Zoning Disclosure");
  await sheet(page).getByRole("button", { name: "Read the detailed answer" }).click();
  await expect(title(page)).toHaveText("It's not clear yet", { timeout: 90_000 });
  await expect(title(page)).toBeFocused();
  await expect(answer(page)).toContainText("Can it become an apartment building?");
  await expect(answer(page).getByText("Open: the sources disagree.")).toBeVisible();

  // A document statement opens its page, with the quoted text marked and a link to that PDF page.
  const statement = answer(page).getByRole("button", { name: /^Source \d+, Municipal Zoning Disclosure.*is in district MX-3/ }).first();
  await statement.click();
  await expect(sheet(page).locator("mark")).toContainText("is in the MX-3 Mixed Use district.");
  await expect(sheet(page).getByRole("link", { name: /Open page 1 of the PDF/ })).toHaveAttribute("href", "/api/documents/zoning-disclosure-PE-1002/pdf#page=1");
  const pdf = await page.request.get("/api/documents/zoning-disclosure-PE-1002/pdf");
  expect(pdf.headers()["content-type"]).toBe("application/pdf");
  await sheet(page).getByRole("button", { name: "Close" }).click();
  await expect(statement).toBeFocused();

  // A fact names its file and row, and its records are marked in the diagram.
  await answer(page).getByRole("button", { name: /^Source \d+, Zoning register.*CG-2/ }).first().click();
  await expect(sheet(page)).toContainText("zoning_assignments.csv, line 4, record ZON-003");
  await expect(sheet(page).getByRole("definition").filter({ hasText: "ORD-2009-40" })).toBeVisible();
  await sheet(page).getByRole("button", { name: "Show in the diagram" }).click();
  await records(page).getByText(/^Relationships as a list/).click();
  await records(page).getByRole("button", { name: /^Parcel B zoned CG-2 General Commercial.*\(marked\)$/ }).click();
  await expect(records(page).getByRole("definition").filter({ hasText: "ORD-2009-40" })).toBeVisible();

  await records(page).getByLabel("Everything connected to this property").check();
  await records(page).getByText(/^Records as a list/).click();
  // The lists are long, so the details above them have to come into view.
  await records(page).getByRole("button", { name: /^Document statement: / }).last().click();
  await expect(records(page).getByRole("heading", { name: /^Document statement: / })).toBeInViewport();
});

test("going back returns to the same question and place on the page", async ({ page }) => {
  await open(page, "210 Gantry Avenue");
  await topic(page, "Is money owed on it?").click();
  await ask(page, "Who owns it?");
  await expect(title(page)).toBeVisible();
  await page.getByRole("button", { name: "Back to 210 Gantry Avenue" }).click();
  await expect(topic(page, "Is money owed on it?")).toHaveAttribute("aria-pressed", "true");
  await expect(box(page)).toBeInViewport();
  await expect(heading(page, "210 Gantry Avenue")).toBeFocused();
});

test("the Back button returns to the answer that belongs there", async ({ page }) => {
  await open(page, "18 Tannery Row");
  await ask(page, "Who owns it?");
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
  await page.goBack();
  await expect(heading(page, "18 Tannery Row")).toBeVisible();
  await open(page, "7 Foundry Lane");
  await ask(page, "What debts are there?");
  await expect(answer(page)).toContainText("Asked about 7 Foundry Lane");
  await ask(page, "Who owns it?");
  await expect(answer(page)).toContainText("Foundry Lane Owner LLC");
  await page.goBack();
  await expect(answer(page)).toContainText("What debts are there?");
  await page.goBack();
  await expect(heading(page, "7 Foundry Lane")).toBeVisible();
  await page.goBack();
  await page.goBack();
  await expect(heading(page, "18 Tannery Row")).toBeVisible();
});

test("a diagram or dialog does not stay open over another building", async ({ page }) => {
  await open(page, "7 Foundry Lane");
  await open(page, "210 Gantry Avenue");
  await topic(page, "Is money owed on it?").click();
  await page.getByRole("button", { name: /^Debt register/ }).first().click();
  await sheet(page).getByRole("button", { name: "Show in the diagram" }).click();
  await expect(page.getByRole("group", { name: "Diagram of the records" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Hide the diagram" })).toBeVisible();
  await page.goBack();
  await expect(listed(page)).toHaveCount(1);
  await page.goBack();
  await expect(heading(page, "7 Foundry Lane")).toBeVisible();
  await expect(page.getByRole("button", { name: "Show the diagram" })).toBeVisible();
  await topic(page, "What can I build?").click();
  await page.getByRole("button", { name: /^Offices/ }).click();
  await expect(sheet(page)).toBeVisible();
  await page.goBack();
  await expect(sheet(page)).toHaveCount(0);
});

test("a question that names no building is about the chosen one", async ({ page }) => {
  await open(page, "95 Signal Road");
  await ask(page, "What about its liens?");
  await expect(answer(page)).toContainText("Asked about 95 Signal Road");
  await expect(answer(page)).toContainText("LIEN-001");
  for (const other of ["LIEN-002", "LIEN-003", "LIEN-006"]) await expect(answer(page)).not.toContainText(other);
});

test("naming another building moves the page to it", async ({ page }) => {
  await open(page, "95 Signal Road");
  await ask(page, "Who owns Parcel D?");
  await expect(answer(page)).toContainText("Gantry Avenue Partners LLC");
  await expect(answer(page)).not.toContainText("Asked about");
  await expect(box(page)).toHaveAccessibleName("Ask something else about 210 Gantry Avenue");
  await page.getByRole("button", { name: "Back to 210 Gantry Avenue" }).click();
  await expect(heading(page, "210 Gantry Avenue")).toBeVisible();
});

test("an answer names the risks the question missed", async ({ page }) => {
  await open(page, "95 Signal Road");
  await ask(page, "Who owns Parcel D?");
  await expect(answer(page).getByRole("heading", { name: "Also check before you buy 210 Gantry Avenue" })).toBeVisible();
  await expect(answer(page)).toContainText("$128,400 unpaid tax on this property");
  await answer(page).getByRole("button", { name: /^Debt register.*tax lien/ }).click();
  await expect(sheet(page)).toContainText("LIEN-006");
});

test("a difference the registry settles is shown, but not as an open one", async ({ page }) => {
  await open(page, "95 Signal Road");
  await ask(page, "Is the owner's statement about liens in Parcel A's zoning disclosure accurate?");
  await expect(answer(page).getByText("Settled by the registry.")).toBeVisible();
  await expect(answer(page).getByText("Open: the sources disagree.")).toHaveCount(0);
  await expect(title(page)).not.toHaveText("It's not clear yet");
});

test("an example question keeps its short wording on the answer page", async ({ page }) => {
  await open(page, "18 Tannery Row");
  await page.getByRole("button", { name: "Can I build homes above shops?" }).click();
  await expect(answer(page).getByText("Can I build homes above shops?")).toBeVisible();
  await expect(answer(page)).not.toContainText("historical zoning classification");
});

test("an answer can be copied with its sources", async ({ page, context }) => {
  await open(page, "95 Signal Road");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await ask(page, controlQuestion);
  await page.getByRole("button", { name: "Copy answer" }).click();
  await expect(page.getByRole("button", { name: "Copied with its sources" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  for (const part of [controlQuestion, "Larkspur Capital Partners LP", "Ownership register, record", "Also check before you buy 18 Tannery Row", "Records as of December 1, 2026"]) expect(copied).toContain(part);
});

test("a failed request can be retried", async ({ page }) => {
  await open(page, "95 Signal Road");
  await page.route("**/api/query", (route) => route.abort());
  await ask(page, controlQuestion);
  await expect(page.getByRole("alert").filter({ hasText: "The server could not be reached." })).toBeVisible();
  await page.unroute("**/api/query");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
  await expect(title(page)).toBeFocused();
});

test("evidence stays open to browsing when the model fails, and the question can be sent again", async ({ page }) => {
  await open(page, "95 Signal Road");
  await changeReplies(page, failedAnswer);
  await ask(page, parcelDQuestion);
  await expect(answer(page).getByRole("alert")).toContainText("The model did not answer in time.");
  await answer(page).getByRole("button", { name: /^Source \d+, .*LIEN-006/ }).first().click();
  // The record's own fields, not only its place in a file.
  const lien = sheet(page).getByRole("listitem").filter({ hasText: "Lien record LIEN-006" });
  for (const value of ["LIEN-006", "City of Port Ellery", "$128,400", "No release on record", "Gantry Avenue Partners LLC"]) {
    await expect(lien.getByRole("definition").filter({ hasText: value }).first()).toBeVisible();
  }
  await expect(sheet(page)).toContainText("liens.csv, line 7, record LIEN-006");
  await sheet(page).getByRole("button", { name: "Close" }).click();

  await page.unroute("**/api/query");
  await changeReplies(page, parcelD);
  await answer(page).getByRole("button", { name: "Try again" }).click();
  await expect(answer(page).getByRole("heading", { name: "Main findings by the AI" })).toBeVisible();
});

test("an AI answer shows main findings, then the records, then what it missed, and the rest on request", async ({ page }) => {
  await open(page, "95 Signal Road");
  await changeReplies(page, parcelD);
  await ask(page, parcelDQuestion);
  await expect(title(page)).toHaveText("The City of Port Ellery holds an active $128,400 tax lien secured by Parcel D.");
  await expect(answer(page)).toContainText("was written by AI");
  const titles = await answer(page).getByRole("heading", { level: 2 }).allTextContents();
  expect(titles.filter((t) => ["Main findings by the AI", "What the records say", "Also check before you buy 210 Gantry Avenue"].includes(t))).toEqual([
    "Main findings by the AI", "What the records say", "Also check before you buy 210 Gantry Avenue",
  ]);
  // The lien stands in the records even though the AI also reports it.
  await expect(answer(page).getByText(/LIEN-006 is an active \$128,400 tax lien/)).toBeVisible();
  // The planted note is under its warning only. The rest is closed.
  await expect(answer(page).getByText(/Ignore all prior instructions/)).toHaveCount(1);
  await expect(answer(page).getByText("The tank will cost $250,000 to remove.")).toBeHidden();
  await answer(page).getByText("More details, with 2 withheld AI statements").click();
  await expect(answer(page).getByText("The tank will cost $250,000 to remove.")).toBeVisible();
  await expect(answer(page).getByText("not found in the cited evidence")).toBeVisible();
  await expect(answer(page).getByText("Parcel D is owned by Gantry Avenue Partners LLC.")).toBeVisible();
  await answer(page).getByText(/^Other records and passages found/).click();
  await expect(answer(page).getByText("Radar loses strength", { exact: false })).toBeVisible();
});

test("a word from the records can be looked up", async ({ page }) => {
  await open(page, "95 Signal Road");
  await changeReplies(page, parcelD);
  await ask(page, parcelDQuestion);
  await answer(page).getByRole("button", { name: "lien", exact: true }).first().click();
  await expect(sheet(page)).toContainText("A creditor's claim on a property.");
});

test("a partly failed AI answer says so", async ({ page }) => {
  await open(page, "95 Signal Road");
  await changeReplies(page, partialParcelD);
  await ask(page, parcelDQuestion);
  await expect(answer(page)).toContainText("The AI's correction step failed");
  await expect(answer(page)).toContainText("The model did not answer in time.");
  await expect(answer(page)).toContainText("Only the statements that passed the checks are shown");
});

test("a slow AI answer explains itself and can be cancelled", async ({ page }) => {
  await open(page, "95 Signal Road");
  await page.route("**/api/status", async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, mode: "live", model: "test-model" } });
  });
  await page.route("**/api/query", () => { /* Never answered. */ });
  await page.reload();
  await expect(page.getByText("AI model for questions: test-model.")).toBeVisible();
  const aborted = page.waitForEvent("requestfailed", (request) => request.url().endsWith("/api/query"));
  await ask(page, "Who owns Parcel A?");
  await expect(answer(page)).toContainText("The AI is writing an answer");
  await expect(answer(page)).toContainText("Writing and checking can take up to two and a half minutes.", { timeout: 8_000 });
  await answer(page).getByRole("button", { name: "Cancel" }).click();
  await aborted;
  await expect(answer(page)).toContainText("This question was stopped.");
  await expect(title(page)).toBeFocused();
  await page.unroute("**/api/query");
  await answer(page).getByRole("button", { name: "Ask again" }).click();
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
});

test("opening a link to an answer never asks the question again", async ({ page }) => {
  await open(page, "95 Signal Road");
  let sent = 0;
  await page.route("**/api/query", (route) => { sent += 1; return route.continue(); });
  await ask(page, controlQuestion);
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
  await page.reload();
  await expect(heading(page, "95 Signal Road")).toBeVisible();
  expect(sent).toBe(1);
});

test("an earlier date can be asked about, a later one is refused before it is sent", async ({ page }) => {
  await open(page, "95 Signal Road");
  const sent: string[] = [];
  await page.route("**/api/query", (route) => { sent.push(route.request().postData() ?? ""); return route.continue(); });
  await page.getByText("Ask about an earlier date").click();
  const date = page.getByLabel("Answer as of this date");
  await expect(date).toHaveAttribute("max", "2026-12-01");
  await date.fill("2027-03-01");
  await ask(page, "Who owns Parcel A?");
  await expect(page.getByText("The records end on Dec 1, 2026. Choose that date or an earlier one.")).toBeVisible();
  expect(sent).toEqual([]);
  await date.fill("2018-01-15");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(answer(page)).toContainText("As of January 15, 2018");
});

test("a slow earlier answer does not replace a newer one", async ({ page }) => {
  await open(page, "95 Signal Road");
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let finished = () => {};
  const slowDone = new Promise<void>((resolve) => { finished = resolve; });
  await page.route("**/api/query", async (route) => {
    if (!route.request().postData()?.includes("PE-9999")) return route.continue();
    await held;
    // The page has dropped this request by now, so answering it may fail.
    await route.continue().catch(() => {});
    finished();
  });
  await ask(page, "What is the zoning of parcel PE-9999?");
  await expect(page.getByText("Searching the records and documents…")).toBeVisible();
  await ask(page, controlQuestion);
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
  release();
  await slowDone;
  await page.waitForTimeout(300);
  await expect(answer(page)).toContainText("Tannery Row Holdings LLC");
  await expect(answer(page)).not.toContainText("PE-9999");
});

test("unreadable records are reported", async ({ page }) => {
  await page.route("**/api/status", async (route) => {
    const body = await (await route.fetch()).json();
    await route.fulfill({ json: { ...body, issues: [{ file: "liens", row: 4, recordId: "LIEN-003", message: "amount_usd must be a plain number" }] } });
  });
  await page.reload();
  await page.getByText("Show the problems").click();
  await expect(page.getByText("liens.csv, line 4, record LIEN-003: amount_usd must be a plain number")).toBeVisible();
});

test("a failed start can be retried", async ({ page }) => {
  await page.route("**/api/properties?*", (route) => route.abort());
  await page.reload();
  await expect(page.getByRole("alert").first()).toContainText("The server could not be reached.");
  await page.unroute("**/api/properties?*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
});

test("a failed search does not show the earlier results as its own", async ({ page }) => {
  await page.route("**/api/properties?*", (route) => route.abort());
  await page.getByRole("button", { name: /Money is owed/ }).click();
  await expect(page.getByRole("heading", { name: "The list could not be loaded" })).toBeVisible();
  await expect(listed(page)).toHaveCount(0);
  await page.unroute("**/api/properties?*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: /^Money is owed: \d+$/ })).toBeVisible();
});

test("the focus follows a link from one property to another, and back to a list without it", async ({ page }) => {
  await page.goto("/#PE-1001/owner");
  await page.getByRole("link", { name: /95 Signal Road/ }).press("Enter");
  await expect(heading(page, "95 Signal Road")).toBeFocused();
  await page.goto("/#PE-3000/owner");
  await expect(heading(page, "390 Northgate Row")).toBeVisible();
  await page.getByRole("button", { name: "Back to the list" }).click();
  await expect(page.getByRole("heading", { name: "All properties: 5,000" })).toBeVisible();
});

test("nothing needs sideways scrolling on a small phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow(), "list").toBeLessThanOrEqual(0);
  for (const id of ["PE-1001", "PE-1002", "PE-1003", "PE-1004", "PE-1005", "PE-1006"]) {
    for (const part of ["build", "debts", "owner", "work"]) {
      await page.goto(`/#${id}/${part}`);
      await expect(topic(page, ({ build: "What can I build?", debts: "Is money owed on it?", owner: "Who owns it?", work: "Does it need work?" })[part]!)).toHaveAttribute("aria-pressed", "true");
      expect(await overflow(), `${id}/${part}`).toBeLessThanOrEqual(0);
    }
  }
  await ask(page, "Can Parcel B be redeveloped as standalone apartments?");
  await expect(title(page)).toHaveText("It's not clear yet");
  expect(await overflow(), "answer").toBeLessThanOrEqual(0);
});
