import {describe, expect, it} from "vite-plus/test";

import {findPuzzleForUrl, puzzleUrlKey} from "./puzzle-url";

const puzzle = (id: string, link: string | null) => ({id, link});

describe("puzzle links", () => {
  it("ignores scheme, www, host case, trailing slash, index page and fragment", () => {
    const key = puzzleUrlKey("https://www.Example.com/puzzles/foo/");
    expect(puzzleUrlKey("http://example.com/puzzles/foo#answer")).toEqual(key);
    expect(puzzleUrlKey("https://example.com/puzzles/foo/index.html")).toEqual(key);
  });

  it("keeps the port and sorts the query", () => {
    expect(puzzleUrlKey("http://localhost:8000/p?b=2&a=1")).toEqual({
      base: "localhost:8000/p",
      query: "a=1&b=2",
      route: "",
    });
  });

  it("isn't a web link", () => {
    expect(puzzleUrlKey("not a url")).toBeNull();
    expect(puzzleUrlKey("mailto:a@b.c")).toBeNull();
  });

  it("finds the puzzle, preferring the same query over none", () => {
    const puzzles = [
      puzzle("none", null),
      puzzle("loose", "https://hunt.example/p/1"),
      puzzle("exact", "https://hunt.example/p/1?round=2"),
      puzzle("other", "https://hunt.example/p/2"),
    ];
    expect(findPuzzleForUrl("https://hunt.example/p/1?round=2", puzzles)?.id).toBe("exact");
    expect(findPuzzleForUrl("https://hunt.example/p/1?utm=x", puzzles)?.id).toBe("loose");
    expect(findPuzzleForUrl("https://hunt.example/p/1/", puzzles)?.id).toBe("loose");
    expect(findPuzzleForUrl("https://hunt.example/p/3", puzzles)).toBeUndefined();
  });

  it("doesn't match a puzzle whose link has a query the page lacks", () => {
    const puzzles = [puzzle("q", "https://hunt.example/p?id=7")];
    expect(findPuzzleForUrl("https://hunt.example/p", puzzles)).toBeUndefined();
  });

  it("keeps a route in the fragment, but not a plain anchor", () => {
    expect(puzzleUrlKey("https://hunt.example/#/puzzle/3/")?.route).toBe("/puzzle/3");
    expect(puzzleUrlKey("https://hunt.example/#!/puzzle/3")?.route).toBe("/puzzle/3");
    expect(puzzleUrlKey("https://hunt.example/#!puzzle/3")?.route).toBe("/puzzle/3");
    expect(puzzleUrlKey("https://hunt.example/#/")?.route).toBe("");
    expect(puzzleUrlKey("https://hunt.example/p#answer")?.route).toBe("");
  });

  it("tells apart puzzles of a hunt that routes in the fragment", () => {
    const puzzles = [
      puzzle("one", "https://hunt.example/#/puzzle/1"),
      puzzle("two", "https://hunt.example/#!/puzzle/2"),
    ];
    expect(findPuzzleForUrl("https://hunt.example/#/puzzle/2", puzzles)?.id).toBe("two");
    expect(findPuzzleForUrl("https://hunt.example/#/puzzle/1/", puzzles)?.id).toBe("one");
    expect(findPuzzleForUrl("https://hunt.example/#/puzzle/3", puzzles)).toBeUndefined();
    expect(findPuzzleForUrl("https://hunt.example/", puzzles)).toBeUndefined();
  });

  it("prefers the link with the page's route over one without", () => {
    const puzzles = [
      puzzle("home", "https://hunt.example/"),
      puzzle("routed", "https://hunt.example/#/puzzle/1"),
    ];
    expect(findPuzzleForUrl("https://hunt.example/#/puzzle/1", puzzles)?.id).toBe("routed");
    expect(findPuzzleForUrl("https://hunt.example/#/puzzle/9", puzzles)?.id).toBe("home");
    expect(findPuzzleForUrl("https://hunt.example/#top", puzzles)?.id).toBe("home");
  });

  it("still ignores plain anchors when matching", () => {
    const puzzles = [puzzle("a", "https://hunt.example/p/1#intro")];
    expect(findPuzzleForUrl("https://hunt.example/p/1#answer", puzzles)?.id).toBe("a");
  });
});
