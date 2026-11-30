import {describe, expect, it} from "vite-plus/test";

import {compactReadState} from "./notifications";

describe("compactReadState", () => {
  it("drops ids that seenAt already covers", () => {
    expect(compactReadState(100, [{id: "a", at: 50}], 200, 10)).toEqual({seenAt: 100, readIds: []});
  });

  it("keeps ids read after mark-all-read up to an older notification", () => {
    // Marked all read up to 100; "b" (at 300) was opened before that, "u" (at 200) is unread.
    expect(compactReadState(100, [{id: "b", at: 300}], 200, 10)).toEqual({
      seenAt: 100,
      readIds: ["b"],
    });
  });

  it("moves seenAt past read ones older than everything unread", () => {
    const read = [
      {id: "c", at: 400},
      {id: "a", at: 200},
      {id: "b", at: 300},
    ];
    // Unread at 350: a and b fold into seenAt, c stays.
    expect(compactReadState(100, read, 350, 10)).toEqual({seenAt: 300, readIds: ["c"]});
    // Nothing unread: everything folds in.
    expect(compactReadState(100, read, undefined, 10)).toEqual({seenAt: 400, readIds: []});
  });

  it("never moves seenAt onto an unread notification's time", () => {
    expect(compactReadState(100, [{id: "a", at: 200}], 200, 10)).toEqual({
      seenAt: 100,
      readIds: ["a"],
    });
  });

  it("keeps the newest ids when over the cap", () => {
    const read = [1, 2, 3, 4].map(n => ({id: `r${n}`, at: 200 + n}));
    expect(compactReadState(100, read, 150, 2)).toEqual({seenAt: 100, readIds: ["r3", "r4"]});
  });
});
