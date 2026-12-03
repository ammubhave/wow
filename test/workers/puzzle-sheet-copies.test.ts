import {eq} from "drizzle-orm";
import {afterEach, beforeAll, describe, expect, it, vi} from "vite-plus/test";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {binExtraCopies, makeFile, saveSheetOutcome} from "@/server/puzzle-worksheet";

import {migrate} from "./db";

beforeAll(migrate);
afterEach(() => vi.restoreAllMocks());

const id = () => crypto.randomUUID();

// No Google sign-in: a token is always there.
vi.mock("@/server/router/services/google", async importOriginal => {
  const original = await importOriginal<typeof import("@/server/router/services/google")>();
  class GoogleService extends original.GoogleService {
    override getAccessToken = async () => "token";
  }
  return {...original, GoogleService};
});

/** A puzzle in a workspace using Google Sheets in Drive folder "folder". */
async function setup(puzzle: Partial<typeof schema.puzzle.$inferInsert> = {}) {
  const workspaceId = id();
  await db
    .insert(schema.organization)
    .values({
      id: workspaceId,
      name: "Waffles",
      slug: workspaceId,
      createdAt: new Date(),
      googleFolderId: "folder",
      sheetsTool: "google",
    });
  const roundId = id();
  await db.insert(schema.round).values({id: roundId, workspaceId, name: "Round"});
  const puzzleId = id();
  await db.insert(schema.puzzle).values({id: puzzleId, roundId, name: "Lighthouse", ...puzzle});
  return puzzleId;
}

type Call = {method: string; url: URL; body: any};

/** Google Drive answering a files list with `listed`, and anything else with a new file. */
function drive(listed: string[]) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({method, url, body});
    if (method === "GET" && url.pathname === "/drive/v3/files") {
      return Response.json({files: listed.map(fileId => ({id: fileId}))});
    }
    return Response.json({id: "new-file"});
  });
  return calls;
}

const trashed = (calls: Call[]) =>
  calls
    .filter(call => call.method === "PATCH" && call.body?.trashed === true)
    .map(call => decodeURIComponent(call.url.pathname.split("/").at(-1)!));

describe("making a puzzle's Google Sheet", () => {
  it("marks the file with the puzzle's id, and looks for one by that mark", async () => {
    const puzzleId = await setup({googleFileJob: {status: "creating"}});
    const calls = drive([]);
    await expect(makeFile(puzzleId)).resolves.toEqual({fileId: "new-file"});
    const lookup = calls.find(call => call.method === "GET")!;
    expect(lookup.url.searchParams.get("q")).toContain(
      `appProperties has { key='wowPuzzleId' and value='${puzzleId}' }`
    );
    const made = calls.find(call => call.method === "POST")!;
    expect(made.body).toMatchObject({appProperties: {wowPuzzleId: puzzleId}});
  });

  it("uses a file an earlier try made", async () => {
    const puzzleId = await setup({googleFileJob: {status: "creating"}});
    const calls = drive(["earlier"]);
    await expect(makeFile(puzzleId)).resolves.toEqual({fileId: "earlier"});
    expect(calls.some(call => call.method === "POST")).toBe(false);
  });

  it("bins a file made by a try that lost the race to save", async () => {
    const puzzleId = await setup({googleSpreadsheetId: "saved"});
    const calls = drive([]);
    await saveSheetOutcome(puzzleId, {fileId: "late"});
    expect(trashed(calls)).toEqual(["late"]);
    const puzzle = await db
      .select({file: schema.puzzle.googleSpreadsheetId})
      .from(schema.puzzle)
      .where(eq(schema.puzzle.id, puzzleId))
      .get();
    expect(puzzle?.file).toBe("saved");
  });

  it("doesn't bin the saved file when its save is retried", async () => {
    const puzzleId = await setup({googleSpreadsheetId: "saved"});
    const calls = drive([]);
    await saveSheetOutcome(puzzleId, {fileId: "saved"});
    expect(trashed(calls)).toEqual([]);
  });
});

describe("binning extra copies of a puzzle's sheet", () => {
  it("bins every marked copy but the one the puzzle uses", async () => {
    const puzzleId = await setup({googleSpreadsheetId: "keep"});
    const calls = drive(["keep", "copy1", "copy2"]);
    await binExtraCopies(puzzleId);
    expect(trashed(calls)).toEqual(["copy1", "copy2"]);
    // Found by the mark only, not by name.
    expect(calls[0]!.url.searchParams.get("q")).not.toContain("name contains");
  });

  it("bins nothing while the puzzle has no file, or another is being made", async () => {
    const noFile = await setup();
    const remaking = await setup({
      googleSpreadsheetId: "keep",
      googleFileJob: {status: "creating"},
    });
    const calls = drive(["keep", "copy1"]);
    await binExtraCopies(noFile);
    await binExtraCopies(remaking);
    expect(calls).toEqual([]);
  });
});
