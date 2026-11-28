import {describe, expect, it} from "vite-plus/test";

import {applyTagChanges, tagChangesFrom} from "./tag-changes";

const row = (name: string, from: string | null = name) => ({name, from});

describe("tagChangesFrom", () => {
  it("is nothing when nothing changed", () => {
    expect(tagChangesFrom([row("a"), row("b")], [])).toEqual({});
  });

  it("renames a row edited in place, and deletes a removed or emptied one", () => {
    expect(tagChangesFrom([row("A", "a"), row("", "b"), row("new", null)], ["c"])).toEqual({
      a: "A",
      b: null,
      c: null,
    });
  });

  it("leaves a name that's still a tag of its own", () => {
    // "a" renamed to "b", but a new row is called "a": puzzles keep "a".
    expect(tagChangesFrom([row("b", "a"), row("a", null)], [])).toEqual({});
    // A duplicate row removed while its twin stays.
    expect(tagChangesFrom([row("a")], ["a"])).toEqual({});
  });

  it("follows swaps and chains from where each row started", () => {
    expect(tagChangesFrom([row("b", "a"), row("a", "b")], [])).toEqual({a: "b", b: "a"});
    expect(tagChangesFrom([row("b", "a"), row("c", "b")], [])).toEqual({a: "b", b: "c"});
  });
});

describe("applyTagChanges", () => {
  it("renames, drops deleted tags, and keeps the first of a clash", () => {
    expect(applyTagChanges(["a", "b", "c"], {a: "b", c: null})).toEqual(["b"]);
    expect(applyTagChanges(["x", "a"], {a: "b"})).toEqual(["x", "b"]);
    expect(applyTagChanges(["a", "b"], {a: "b", b: "c"})).toEqual(["b", "c"]);
  });
});
