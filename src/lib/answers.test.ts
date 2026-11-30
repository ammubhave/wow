import {describe, expect, it} from "vite-plus/test";

import {
  formatAnswers,
  joinAnswers,
  normalizeAnswer,
  solvedByAnswer,
  parseTypedAnswers,
  splitAnswers,
  withAddedAnswer,
  withAnswerEdits,
} from "./answers";

describe("answers", () => {
  it("keeps several answers one per line", () => {
    expect(joinAnswers(["foo", " bar ", ""])).toBe("FOO\nBAR");
    expect(joinAnswers([])).toBeNull();
    expect(splitAnswers("FOO\nBAR\n")).toEqual(["FOO", "BAR"]);
    expect(splitAnswers(null)).toEqual([]);
  });

  it("shows them with a dot, and reads them back from ; or the dot", () => {
    expect(formatAnswers("FOO\nBAR")).toBe("FOO · BAR");
    expect(parseTypedAnswers("foo; bar")).toBe("FOO\nBAR");
    expect(parseTypedAnswers("FOO · BAR")).toBe("FOO\nBAR");
    expect(parseTypedAnswers("  ")).toBeNull();
  });

  it("compares guesses ignoring case, spaces and punctuation", () => {
    expect(normalizeAnswer("Ice-cream bar!")).toBe(normalizeAnswer("ICECREAMBAR"));
    expect(normalizeAnswer("café")).toBe("CAFÉ");
  });
});

describe("solvedByAnswer", () => {
  it("marks a puzzle solved once all its answers are in", () => {
    expect(solvedByAnswer("KEYHOLE", {answerCount: 1, status: null})).toEqual({status: "solved"});
    expect(solvedByAnswer("RED", {answerCount: 2, status: "active"})).toEqual({});
    expect(solvedByAnswer(joinAnswers(["RED", "BLUE"]), {answerCount: 2, status: null})).toEqual({
      status: "solved",
    });
  });
  it("leaves solved puzzles and cleared answers alone", () => {
    expect(solvedByAnswer("KEYHOLE", {answerCount: 1, status: "backsolved"})).toEqual({});
    expect(solvedByAnswer("", {answerCount: 1, status: "active"})).toEqual({});
  });

  it("adds a correct guess: replacing a single answer, joining several once", () => {
    expect(withAddedAnswer("OLD", "new", 1)).toBe("NEW");
    expect(withAddedAnswer(null, "foo", 2)).toBe("FOO");
    expect(withAddedAnswer("FOO", "bar", 2)).toBe("FOO\nBAR");
    expect(withAddedAnswer("FOO\nBAR", "f-o-o", 2)).toBe("FOO\nBAR");
  });

  it("applies only the boxes someone edited to the latest answers", () => {
    // You typed in box 1 while a teammate filled box 2 (stored first, as answers are in order).
    expect(withAnswerEdits("MATE", ["", ""], {0: "mine"})).toBe("MATE\nMINE");
    // Changing an answer replaces it where it is, whatever a teammate changed meanwhile.
    expect(withAnswerEdits("A\nB\nX", ["A", "B", ""], {1: "c"})).toBe("A\nC\nX");
    // Clearing a box removes just that answer.
    expect(withAnswerEdits("A\nB", ["A", "B"], {0: ""})).toBe("B");
    // A teammate removed the answer you were changing: yours is added.
    expect(withAnswerEdits("B", ["A", "B"], {0: "c"})).toBe("B\nC");
    // A teammate entered the same answer: it isn't doubled.
    expect(withAnswerEdits("A\nC", ["A", ""], {1: "c"})).toBe("A\nC");
    // Untouched boxes change nothing.
    expect(withAnswerEdits("A", ["A", ""], {0: "a"})).toBe("A");
    expect(withAnswerEdits(null, ["", ""], {})).toBeNull();
  });
});
