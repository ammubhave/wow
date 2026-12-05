import {describe, expect, it} from "vite-plus/test";

import {MAX_PASTE_ROWS, pastedRowCount} from "./sheet-paste";

describe("pastedRowCount", () => {
  it("counts lines of plain text", () => {
    expect(pastedRowCount("one", undefined)).toBe(1);
    expect(pastedRowCount("a\tb\nc\td", undefined)).toBe(2);
    expect(pastedRowCount("a\r\nb\r\nc", undefined)).toBe(3);
    expect(pastedRowCount("a\rb", undefined)).toBe(2);
  });

  it("doesn't count a trailing line break as a row", () => {
    expect(pastedRowCount("a\nb\n", undefined)).toBe(2);
    expect(pastedRowCount("a\r\nb\r\n", undefined)).toBe(2);
  });

  it("counts nothing for an empty paste", () => {
    expect(pastedRowCount("", undefined)).toBe(0);
    expect(pastedRowCount(undefined, undefined)).toBe(0);
  });

  it("counts table rows when there's HTML, as Univer uses it", () => {
    const html =
      "<table><tr><td>a</td></tr><TR class='x'><td>b</td></TR><tr\n><td>c</td></tr></table>";
    expect(pastedRowCount("a\nb\nc\nd\ne", html)).toBe(3);
    // Not <track> or <tbody>.
    expect(pastedRowCount("x", "<table><tbody><tr><td>1</td></tr></tbody></table><track>")).toBe(1);
  });

  it("falls back to the text when the HTML has no table", () => {
    expect(pastedRowCount("a\nb", "<p>a</p><p>b</p>")).toBe(2);
  });

  it("puts a word list past the limit over it", () => {
    const words = Array.from({length: MAX_PASTE_ROWS + 1}, (_, i) => `w${i}`).join("\n");
    expect(pastedRowCount(words, undefined)).toBeGreaterThan(MAX_PASTE_ROWS);
  });
});
