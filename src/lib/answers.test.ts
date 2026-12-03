import {describe, expect, it} from "vite-plus/test";

import {
  formatAnswers,
  joinAnswers,
  normalizeAnswer,
  solvedByAnswer,
  parseTypedAnswers,
  splitAnswers,
  typedAnswerChange,
  withAddedAnswer,
  withAnswerEdits,
  withTypedAnswers,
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

describe("withTypedAnswers", () => {
  it("applies only the answers someone added or took out to the latest answers", () => {
    // You added one while a teammate's guess came in: both stay.
    expect(withTypedAnswers("A\nMATE", "A", "a; mine")).toBe("A\nMATE\nMINE");
    // Taking one out removes just that one.
    expect(withTypedAnswers("A\nB\nMATE", "A\nB", "B")).toBe("B\nMATE");
    // Changing one changes it where it is.
    expect(withTypedAnswers("A\nB\nMATE", "A\nB", "A; C")).toBe("A\nC\nMATE");
    // A teammate entered the same one: it isn't doubled.
    expect(withTypedAnswers("A\nC", "A", "A; C")).toBe("A\nC");
    // Clearing the box takes out what it showed, not what a teammate added since.
    expect(withTypedAnswers("A\nMATE", "A", "  ")).toBe("MATE");
    expect(withTypedAnswers("A", "A", "")).toBeNull();
  });

  it("is the latest answers, as they are, when nothing was added or taken out", () => {
    expect(withTypedAnswers("A\nMATE", "A", " a ")).toBe("A\nMATE");
    // Reordering isn't a change (answers are kept in the order they came).
    expect(withTypedAnswers("A\nB", "A\nB", "B; A")).toBe("A\nB");
    expect(withTypedAnswers(null, null, "")).toBeNull();
  });
});

describe("typedAnswerChange", () => {
  it("replaces a single answer with what was typed, trimmed", () => {
    expect(typedAnswerChange(null, null, "  beacon ", 1)).toBe("BEACON");
    expect(typedAnswerChange("OLD", "OLD", "   ", 1)).toBe("");
    // A teammate's answer came in meanwhile: yours replaces it.
    expect(typedAnswerChange("MATE", null, "mine", 1)).toBe("MINE");
  });

  it("changes nothing when what was typed is what was there", () => {
    // Typed back what it was when you started: a teammate's answer since stays.
    expect(typedAnswerChange("MATE", "OLD", "old ", 1)).toBeUndefined();
    expect(typedAnswerChange("SAME", null, "same", 1)).toBeUndefined();
    expect(typedAnswerChange(null, null, " ", 1)).toBeUndefined();
    expect(typedAnswerChange("A\nMATE", "A", "a", 2)).toBeUndefined();
  });

  it("keeps a teammate's answer to a puzzle with several", () => {
    expect(typedAnswerChange("A\nMATE", "A", "A; mine", 3)).toBe("A\nMATE\nMINE");
    expect(typedAnswerChange("A\nMATE", "A", "", 2)).toBe("MATE");
    expect(typedAnswerChange("A", "A", "", 2)).toBe("");
  });
});
