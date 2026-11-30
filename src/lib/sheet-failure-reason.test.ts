import {describe, expect, it} from "vite-plus/test";

import {encodeSheetFailure, sheetFailureText} from "./sheet-failure-reason";

describe("sheetFailureText", () => {
  it("shows an older job's text as it is", () => {
    expect(sheetFailureText("Google Drive kept failing: boom")).toBe(
      "Google Drive kept failing: boom"
    );
  });

  it("translates a stored reason", () => {
    const detail = encodeSheetFailure({code: "makeFailed", status: 403, message: "No access"});
    expect(sheetFailureText(detail)).toBe("Google Drive could not make the file (403): No access");
  });

  it("translates the reason inside a kept-failing one", () => {
    const inner = encodeSheetFailure({code: "lookupFailed", status: 503, message: "Busy"});
    expect(sheetFailureText(encodeSheetFailure({code: "keptFailing", reason: inner}))).toBe(
      "Google Drive kept failing: Google Drive could not look for the file (503): Busy"
    );
    expect(sheetFailureText(encodeSheetFailure({code: "keptFailing", reason: "timeout"}))).toBe(
      "Google Drive kept failing: timeout"
    );
  });

  it("shows a malformed reason as it is", () => {
    expect(sheetFailureText("reason:{bad")).toBe("reason:{bad");
  });
});
