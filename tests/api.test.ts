import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET as getDocument } from "../src/app/api/documents/[docId]/route.ts";
import { GET as getPdf } from "../src/app/api/documents/[docId]/pdf/route.ts";
import { GET as getGraph } from "../src/app/api/graph/route.ts";
import { GET as getProperty } from "../src/app/api/properties/[parcelId]/route.ts";
import { GET as getList } from "../src/app/api/properties/route.ts";
import { POST as postQuery } from "../src/app/api/query/route.ts";
import { GET as getStatus } from "../src/app/api/status/route.ts";
import { QueryInputError } from "../src/core/queries.ts";
import type { GraphView, QueryResponse, StatusResponse, Workbench } from "../src/server/contract.ts";
import { getWorkbench } from "../src/server/workbench.ts";
import { build, seedFiles } from "./helpers.ts";

vi.mock("../src/server/workbench.ts", () => ({ getWorkbench: vi.fn() }));

const status: StatusResponse = {
  mode: "no_model", model: null, search: "keyword_only", asOf: "2026-12-01",
  counts: { parcels: 1, companies: 2, liens: 3, documents: 1, chunks: 4 },
  issues: [{ file: "liens", row: 4, recordId: "LIEN-003", message: "amount_usd must be a plain number" }],
};
const graphView: GraphView = {
  nodes: [{ id: "district:LI-1", type: "district", label: "LI-1 Light Industrial", source: null }], edges: [],
};
const reply: QueryResponse = {
  status: "not_found", mode: null, summary: "Not on record.", claims: [], removedClaims: [], missing: [], error: null,
  pack: {
    question: "q", asOf: "2026-12-01", route: "none", routeReason: "r", entities: [], facts: [], passages: [],
    conflicts: [], missing: [], warnings: [],
  },
  graph: { nodes: [], edges: [] }, alsoOnRecord: [], askedAbout: null, asksUse: null,
};
const ask = vi.fn<Workbench["ask"]>();
const inspection = {
  docId: "inspection-PE-1001-2026", title: "Property Inspection Report", issuer: "Tester", issuedOn: "2026-08-19",
  parcelId: "PE-1001", pages: [{ page: 1, text: "Page one." }],
};
const notes = { ...inspection, docId: "text-only", textOnly: true };
const list = vi.fn<Workbench["list"]>();
const workbench: Workbench = {
  graph: build(seedFiles()).graph, documents: new Map([inspection, notes].map((d) => [d.docId, d])), ask, status: () => status, risks: () => [],
  connected: (id) => (id === "PE-1001" ? graphView : null), list, property: () => null,
};

function post(body: BodyInit, contentType = "application/json; charset=utf-8") {
  // Node needs `duplex` to send a stream. The DOM types do not know it.
  const init = { method: "POST", body, headers: { "Content-Type": contentType }, duplex: "half" };
  return postQuery(new Request("http://test/api/query", init));
}
const request = new Request("http://test/");
const withId = (docId: string) => ({ params: Promise.resolve({ docId }) });

beforeEach(() => {
  ask.mockReset().mockResolvedValue(reply);
  vi.mocked(getWorkbench).mockReset().mockResolvedValue(workbench);
});

describe("POST /api/query", () => {
  it("passes the trimmed question, the date and the property on, and returns the answer", async () => {
    const response = await post(JSON.stringify({ question: "  Who owns Parcel A?  ", asOf: "2019-06-30", parcelId: "PE-1002" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(reply);
    expect(ask).toHaveBeenCalledWith("Who owns Parcel A?", { asOf: "2019-06-30", parcelId: "PE-1002", cancelled: expect.any(AbortSignal) });
  });

  it("leaves the date to the workbench when none is given", async () => {
    await post(JSON.stringify({ question: "Who owns Parcel A?" }));
    expect(ask).toHaveBeenCalledWith("Who owns Parcel A?", { cancelled: expect.any(AbortSignal) });
  });

  it.each([
    ["broken JSON", "{", "The request is not valid JSON."],
    ["no question", "{}", "Enter a question."],
    ["a blank question", JSON.stringify({ question: "   " }), "Enter a question."],
    ["a question over the limit", JSON.stringify({ question: "a".repeat(501) }), "Keep the question to 500 characters or fewer."],
    ["a date that does not exist", JSON.stringify({ question: "q", asOf: "2026-02-30" }), "Enter the date as YYYY-MM-DD."],
  ])("rejects %s with 400", async (_name, body, error) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
    expect(ask).not.toHaveBeenCalled();
  });

  it("accepts a question of exactly 500 characters", async () => {
    expect((await post(JSON.stringify({ question: "a".repeat(500) }))).status).toBe(200);
  });

  it("rejects unknown fields, so a misspelled date is not ignored", async () => {
    expect((await post(JSON.stringify({ question: "q", asof: "2019-06-30" }))).status).toBe(400);
  });

  it.each(["text/plain", "application/x-www-form-urlencoded", "text/plain; x=application/json"])(
    "refuses %s, which another website could send from the analyst's browser", async (contentType) => {
      const response = await post(JSON.stringify({ question: "q" }), contentType);
      expect(response.status).toBe(415);
      expect(ask).not.toHaveBeenCalled();
    });

  it("accepts a body of 16 KB and refuses one byte more", async () => {
    const body = JSON.stringify({ question: "q" });
    expect((await post(body.padEnd(16_384))).status).toBe(200);
    expect((await post(body.padEnd(16_385))).status).toBe(413);
  });

  it("stops reading a body without a stated length once it is too long", async () => {
    let sent = 0;
    const endless = new ReadableStream({ pull(controller) { sent += 1; controller.enqueue(new Uint8Array(1024)); } });
    const response = await post(endless);
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: "The request is too large." });
    expect(sent).toBeLessThan(20);
  });

  it("answers 8 questions at a time, refuses the ninth, and frees the place of a finished or failed one", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const finish: { resolve: (r: QueryResponse) => void; reject: (e: Error) => void }[] = [];
    ask.mockImplementation(() => new Promise((resolve, reject) => { finish.push({ resolve, reject }); }));
    const send = () => post(JSON.stringify({ question: "q" }));
    const running = Array.from({ length: 8 }, send);
    await vi.waitFor(() => expect(finish).toHaveLength(8));

    const refused = await send();
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: "The server is busy with other questions. Wait a few seconds and try again." });

    finish[0]?.resolve(reply);
    finish[1]?.reject(new Error("broken"));
    expect((await running[0])?.status).toBe(200);
    expect((await running[1])?.status).toBe(500);
    running.push(send(), send());
    await vi.waitFor(() => expect(finish).toHaveLength(10));
    finish.forEach(({ resolve }) => resolve(reply));
    expect((await Promise.all(running.slice(2))).map((r) => r.status)).toEqual(Array(8).fill(200));
    log.mockRestore();
  });

  it("explains a question the graph cannot accept", async () => {
    ask.mockRejectedValue(new QueryInputError("Unknown parcel: PE-9"));
    const response = await post(JSON.stringify({ question: "q" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Unknown parcel: PE-9" });
  });

  it("hides the details of an unexpected error but logs them", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failure = new Error("key sk-secret rejected at /srv/app.ts");
    ask.mockRejectedValue(failure);
    const response = await post(JSON.stringify({ question: "q" }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Something went wrong on the server. Nothing was answered. Please try again." });
    expect(log).toHaveBeenCalledWith("API request failed", failure);
    log.mockRestore();
  });
});

describe("GET routes", () => {
  it("returns the status with its load issues", async () => {
    expect(await (await getStatus()).json()).toEqual(status);
  });

  it("returns the records connected to one property, and 404 for an unknown one", async () => {
    expect(await (await getGraph(new Request("http://test/api/graph?parcel=PE-1001"))).json()).toEqual(graphView);
    for (const query of ["", "?parcel=PE-9"]) expect((await getGraph(new Request(`http://test/api/graph${query}`))).status).toBe(404);
    expect((await getProperty(request, { params: Promise.resolve({ parcelId: "PE-9" }) })).status).toBe(404);
  });

  it("passes the search and filters on, and refuses others", async () => {
    list.mockReturnValue({ totals: { all: 0, byLevel: [0, 0, 0], byKind: { debt: 0, split: 0, ban: 0, work: 0, inspection: 0, owner: 0 } }, found: 0, page: 0, rows: [], street: [] });
    expect((await getList(new Request("http://test/api/properties?text=harbor&kind=debt&level=2&sort=owed&page=3"))).status).toBe(200);
    expect(list).toHaveBeenCalledWith({ text: "harbor", kind: "debt", level: 2, sort: "owed", page: 3, size: 20 });
    for (const query of ["kind=x", "level=3", "sort=x", "page=-1", "page=1e9", `text=${"a".repeat(201)}`]) {
      expect((await getList(new Request(`http://test/api/properties?${query}`))).status, query).toBe(400);
    }
  });

  it("has no PDF for a document that is on file as text", async () => {
    expect((await getDocument(request, withId("text-only"))).status).toBe(200);
    expect((await getPdf(request, withId("text-only"))).status).toBe(404);
  });

  it("answers 500, not an empty status, when the workbench cannot be built", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(getWorkbench).mockRejectedValue(new Error("Cannot read registry \"liens\""));
    const response = await getStatus();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("liens");
    log.mockRestore();
  });

  it("returns a document with its page text", async () => {
    expect(await (await getDocument(request, withId("inspection-PE-1001-2026"))).json()).toEqual(inspection);
  });

  it("returns the original PDF", async () => {
    const response = await getPdf(request, withId("inspection-PE-1001-2026"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect((await response.text()).slice(0, 5)).toBe("%PDF-");
  });

  it.each([
    // Exists on disk, but the workbench does not list it.
    "inspection-PE-1001-2017",
    "../registries/liens.csv", "../documents/inspection-PE-1001-2026", "inspection-PE-1001-2026.pdf", "",
  ])("answers 404 for a document the workbench does not know: %s", async (docId) => {
    expect((await getDocument(request, withId(docId))).status).toBe(404);
    expect((await getPdf(request, withId(docId))).status).toBe(404);
  });
});
