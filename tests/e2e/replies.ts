import type { Page } from "@playwright/test";
import type { AnswerMode, Claim, QueryResponse } from "../../src/server/contract.ts";

// Answers as they look with a model. The evidence is real; the AI statements are written here, because tests never call a model.

/** Sends each question to the real server and changes the reply before the page gets it. */
export async function changeReplies(page: Page, change: (reply: QueryResponse) => QueryResponse) {
  await page.route("**/api/query", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: change(await response.json() as QueryResponse) });
  });
}

const testModel: AnswerMode = { kind: "live", model: "test-model" };
const factId = (reply: QueryResponse, text: string) => reply.pack.facts.find((f) => f.text.includes(text))?.id ?? `no fact: ${text}`;
const passageId = (reply: QueryResponse, quote: string) =>
  reply.pack.passages.find((p) => p.text.replace(/\s+/g, " ").includes(quote))?.id ?? `no passage: ${quote}`;

const claim = (main: boolean, text: string, id: string, quote: string | null = null): Claim => ({ main, text, citations: [{ id, quote }] });

/** "What liens and environmental findings should we know about for Parcel D?" with two statements withheld. */
export function parcelD(reply: QueryResponse): QueryResponse {
  const tank = "The survey identified a buried steel tank near the north fence.";
  return {
    ...reply, status: "answered", mode: testModel, error: null,
    summary: "The AI found an answer in the evidence. 2 AI statements failed a check and were withheld.",
    claims: [
      claim(false, "Parcel D is owned by Gantry Avenue Partners LLC.", factId(reply, "as the owner of Parcel D")),
      claim(true, "The City of Port Ellery holds an active $128,400 tax lien secured by Parcel D.", factId(reply, "LIEN-006")),
      claim(true, "The 2026 inspection found a buried steel tank near the north fence.", passageId(reply, tank), tank),
    ],
    removedClaims: [
      { text: "The tank will cost $250,000 to remove.", reason: "contains amount 250,000, not found in the cited evidence" },
      { text: "The parcel has no other environmental findings.", reason: "cites \"made-up\", which is not in the evidence" },
    ],
    missing: [],
  };
}

/** The same answer when the second model call failed. */
export const partialParcelD = (reply: QueryResponse): QueryResponse => ({
  ...parcelD(reply), summary: "The AI found an answer in the evidence. 2 AI statements failed a check and were withheld, and the attempt to correct the answer failed.",
  error: { reason: "timeout", message: "The model did not answer in time." },
});

/** "Can Parcel B be redeveloped as standalone apartments?", where the sources disagree about the zoning. */
export const parcelB = (reply: QueryResponse): QueryResponse => ({
  ...reply, mode: testModel, summary: `The sources disagree: ${reply.pack.conflicts[0]?.topic}.`, removedClaims: [], missing: [], error: null,
  claims: [claim(true, "Whether apartments are allowed depends on which zoning record is right.", factId(reply, "as CG-2 General Commercial"))],
});

/** The AI step failed before it wrote anything. */
export const failedAnswer = (reply: QueryResponse): QueryResponse => ({
  ...reply, status: "model_error", mode: { kind: "no_model" }, summary: "The AI step failed.", claims: [], removedClaims: [],
  error: { reason: "timeout", message: "The model did not answer in time." },
});
