import {describe, expect, it} from "vite-plus/test";

import {choosePuzzleSheet, hasBothSheets} from "./puzzle-sheet";

const puzzle = (
  googleSpreadsheetId: string | null,
  googleFileJob: Parameters<typeof choosePuzzleSheet>[0]["googleFileJob"]
) => ({googleSpreadsheetId, googleFileJob});

describe("choosePuzzleSheet", () => {
  it("shows the Google Sheet once it's made", () => {
    expect(choosePuzzleSheet(puzzle("file", null))).toEqual({kind: "google"});
  });

  it("shows the built-in sheet when the workspace doesn't use Google", () => {
    expect(choosePuzzleSheet(puzzle(null, null))).toEqual({kind: "builtIn"});
  });

  it("waits for a new puzzle's Google Sheet", () => {
    expect(choosePuzzleSheet(puzzle(null, {status: "creating"}))).toEqual({kind: "creating"});
  });

  it("falls back to the built-in sheet when the Google Sheet failed", () => {
    const job = {status: "failed", detail: "reason:x", builtInFallback: true} as const;
    expect(choosePuzzleSheet(puzzle(null, job))).toEqual({
      kind: "builtIn",
      failed: {detail: "reason:x"},
    });
  });

  it("falls back for a job that failed before the fallback mark existed", () => {
    expect(choosePuzzleSheet(puzzle(null, {status: "failed"}))).toMatchObject({kind: "builtIn"});
  });

  it("keeps the built-in sheet while Google tries again", () => {
    expect(choosePuzzleSheet(puzzle(null, {status: "creating", builtInFallback: true}))).toEqual({
      kind: "builtIn",
      retrying: true,
    });
  });

  it("offers both once a retry makes the Google Sheet, the Google one first", () => {
    const both = puzzle("file", {status: "made", builtInFallback: true});
    expect(hasBothSheets(both)).toBe(true);
    expect(choosePuzzleSheet(both)).toEqual({kind: "google"});
    expect(choosePuzzleSheet(both, "builtIn")).toEqual({kind: "builtIn"});
    expect(choosePuzzleSheet(both, "google")).toEqual({kind: "google"});
  });

  it("never hides a Google Sheet behind a built-in one nobody used", () => {
    const google = puzzle("file", null);
    expect(hasBothSheets(google)).toBe(false);
    expect(choosePuzzleSheet(google, "builtIn")).toEqual({kind: "google"});
  });
});
