import {describe, expect, it} from "vite-plus/test";

import {mentionMarkdown} from "@/server/notifications";

import {mentionsHere} from "./chat-text";

describe("mentionsHere", () => {
  it("finds @here as a word of its own, any case", () => {
    expect(mentionsHere("@here anyone?")).toBe(true);
    expect(mentionsHere("stuck, @HERE")).toBe(true);
    expect(mentionsHere("(@here)")).toBe(true);
  });

  it("ignores @here inside other words and addresses", () => {
    expect(mentionsHere("@heretic")).toBe(false);
    expect(mentionsHere("me@here.com")).toBe(false);
    expect(mentionsHere("@@here")).toBe(false);
  });

  it("ignores a mention of someone whose name starts with Here", () => {
    const mention = mentionMarkdown("Here Be Dragons", "user-1");
    expect(mentionsHere(`${mention} look at this`)).toBe(false);
    expect(mentionsHere(`hi ${mention}`)).toBe(false);
  });

  it("still finds @here next to a mention", () => {
    expect(mentionsHere(`${mentionMarkdown("Here Be Dragons", "user-1")} @here`)).toBe(true);
  });
});
