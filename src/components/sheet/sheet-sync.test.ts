import type {FUniver, IUndoRedoItem, Univer} from "@univerjs/presets";
import {afterEach, describe, expect, test, vi} from "vite-plus/test";

import type {SheetEntry, SheetMutation, SheetSentMessage} from "@/server/do/sheet";

import {
  pendingFormulas,
  QUIET_CHECK_MS,
  rebasePending,
  SheetSync,
  transformHistoryStacks,
} from "./sheet-sync";

const U = {unitId: "u", subUnitId: "s"};
const insRow = (r: number): SheetMutation => ({
  id: "sheet.mutation.insert-row",
  params: {...U, range: {startRow: r, endRow: r, startColumn: 0, endColumn: 25, rangeType: 1}},
});
const set = (r: number, v: string): SheetMutation => ({
  id: "sheet.mutation.set-range-values",
  params: {...U, cellValue: {[r]: {0: {v}}}},
});
const entry = (seq: number, batchId: string, mutations: SheetMutation[]): SheetEntry => ({
  seq,
  batchId,
  mutations,
});

describe("edits kept through a resync", () => {
  test("unsent edits move over the entries this client hadn't seen", () => {
    // Made on top of entry 5; the room has 4-7 after its snapshot at 3.
    const result = rebasePending({inflight: null, buffer: [set(4, "x")], since: 5}, 3, [
      entry(4, "t1", [set(0, "a")]),
      entry(5, "t2", [set(1, "b")]),
      entry(6, "t3", [insRow(0)]),
    ]);
    expect(result).toEqual({mutations: [set(5, "x")], exact: true});
  });
  test("the batch in flight is dropped if the room has it, and later edits move over the rest", () => {
    const result = rebasePending(
      {inflight: {batchId: "mine", mutations: [set(2, "sent")]}, buffer: [set(4, "x")], since: 5},
      0,
      [entry(6, "t1", [insRow(0)]), entry(7, "mine", [set(3, "sent")]), entry(8, "t2", [insRow(0)])]
    );
    expect(result).toEqual({mutations: [set(6, "x")], exact: true});
  });
  test("a batch the room doesn't have is kept, ahead of later edits", () => {
    const result = rebasePending(
      {inflight: {batchId: "mine", mutations: [set(2, "sent")]}, buffer: [set(4, "x")], since: 5},
      0,
      [entry(6, "t1", [insRow(0)])]
    );
    expect(result).toEqual({mutations: [set(3, "sent"), set(5, "x")], exact: true});
  });
  test("the room says it has the batch in flight: its entry isn't taken for a teammate's", () => {
    // A row inserted (in flight), then a value typed below it (buffered, on top of the insert).
    const result = rebasePending(
      {
        inflight: {batchId: "mine", mutations: [insRow(2)]},
        inflightApplied: true,
        buffer: [set(3, "x")],
        since: 5,
      },
      0,
      [entry(6, "mine", [insRow(2)])]
    );
    expect(result).toEqual({mutations: [set(3, "x")], exact: true});
  });
  test("the batch in flight is in the room's snapshot: later edits move over the rest only", () => {
    const result = rebasePending(
      {
        inflight: {batchId: "mine", mutations: [insRow(2)]},
        inflightApplied: true,
        buffer: [set(3, "x")],
        since: 5,
      },
      6,
      [entry(7, "t1", [insRow(0)])]
    );
    expect(result).toEqual({mutations: [set(4, "x")], exact: false});
  });
  test("a teammate's write of the same cell ordered first gives way to ours", () => {
    const result = rebasePending({inflight: null, buffer: [set(0, "mine")], since: 1}, 0, [
      entry(2, "t1", [set(0, "theirs")]),
    ]);
    expect(result.mutations).toEqual([set(0, "mine")]);
  });
  test("offline past the snapshot: the edits are redone as made, and flagged", () => {
    const result = rebasePending({inflight: null, buffer: [set(4, "x")], since: 2}, 10, [
      entry(11, "t1", [insRow(0)]),
    ]);
    expect(result).toEqual({mutations: [set(5, "x")], exact: false});
  });
  test("nothing pending: nothing to redo", () => {
    expect(rebasePending({inflight: null, buffer: [], since: 0}, 0, [])).toEqual({
      mutations: [],
      exact: true,
    });
  });
});

const delRow = (r: number): SheetMutation => ({
  id: "sheet.mutation.remove-rows",
  params: {...U, range: {startRow: r, endRow: r, startColumn: 0, endColumn: 25, rangeType: 1}},
});
const formula = (r: number, f: string): SheetMutation => ({
  id: "sheet.mutation.set-range-values",
  params: {...U, cellValue: {[r]: {0: {f}}}},
});
const sort = (order: Record<number, number>): SheetMutation => {
  const rows = Object.keys(order).map(Number);
  return {
    id: "sheet.mutation.reorder-range",
    params: {
      ...U,
      range: {startRow: Math.min(...rows), endRow: Math.max(...rows), startColumn: 0, endColumn: 0},
      order,
    },
  };
};
/** An undo history item, as Univer keeps them. */
const item = (redoMutations: SheetMutation[], undoMutations: SheetMutation[]): IUndoRedoItem => ({
  unitID: "u",
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Univer's own mutation JSON.
  redoMutations: redoMutations as IUndoRedoItem["redoMutations"],
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Univer's own mutation JSON.
  undoMutations: undoMutations as IUndoRedoItem["undoMutations"],
});

describe("undo history through a teammate's edit", () => {
  test("older items are moved in their own rows, not the current ones", () => {
    // Typed into row 2, then inserted a row at the top: what was typed is now in row 3.
    const typed = item([set(2, "x")], [set(2, "old")]);
    const inserted = item([insRow(0)], [delRow(0)]);
    // A teammate inserts a row at row 3 (as the sheet is now): the typed cell moves to row 4.
    transformHistoryStacks([typed, inserted], [], [insRow(3)]);
    expect(inserted.undoMutations).toEqual([delRow(0)]);
    // Undoing the insert first leaves the typed cell in row 3 (row 2 before the insert).
    expect(typed.undoMutations).toEqual([set(3, "old")]);
    expect(typed.redoMutations).toEqual([set(3, "x")]);
  });
  test("an item's redo moves the way its undo leaves the sheet", () => {
    const inserted = item([insRow(0)], [delRow(0)]);
    transformHistoryStacks([inserted], [], [insRow(0)]);
    // The teammate's row is above ours: undo removes ours (now row 1); redo, once ours is gone,
    // inserts below theirs.
    expect(inserted.undoMutations).toEqual([delRow(1)]);
    expect(inserted.redoMutations).toEqual([insRow(1)]);
  });
  test("the redo stack moves from its top down", () => {
    // Undone: typing into row 2 after inserting a row at the top (so the typing was undone first,
    // and its redo comes after the insert's).
    const inserted = item([insRow(0)], [delRow(0)]);
    const typed = item([set(2, "x")], [set(2, "old")]);
    transformHistoryStacks([], [typed, inserted], [insRow(2)]);
    expect(inserted.redoMutations).toEqual([insRow(0)]);
    // After redoing the insert, the teammate's row is at 3, below the typed cell.
    expect(typed.redoMutations).toEqual([set(2, "x")]);
    expect(typed.undoMutations).toEqual([set(2, "old")]);
  });
  test("undoing a write follows the cell through a teammate's sort", () => {
    const typed = item([set(1, "x")], [set(1, "old")]);
    // Row 1's cells go to row 3.
    transformHistoryStacks([typed], [], [sort({1: 2, 2: 3, 3: 1})]);
    expect(typed.undoMutations).toEqual([set(3, "old")]);
  });
  test("undoing a sort is moved through a teammate's insert", () => {
    const sorted = item([sort({1: 2, 2: 1})], [sort({2: 1, 1: 2})]);
    transformHistoryStacks([sorted], [], [insRow(0)]);
    expect(sorted.undoMutations).toEqual([sort({3: 2, 2: 3})]);
  });
});

describe("unconfirmed formulas rewritten after a teammate's insert", () => {
  test("a value typed over a formula afterwards stays", () => {
    expect(pendingFormulas([formula(0, "=B1"), set(0, "hello")])).toEqual([]);
  });
  test("a row inserted afterwards moves the formula's cell", () => {
    expect(pendingFormulas([formula(4, "=B5"), insRow(0)])).toEqual([formula(5, "=B6")]);
  });
  test("a formula on its own is rewritten as it is", () => {
    expect(pendingFormulas([set(1, "x"), formula(4, "=B5")])).toEqual([formula(4, "=B5")]);
  });
});

/** A SheetSync on a stand-in workbook, recording what it sends. */
function syncWithSentMessages() {
  const sent: SheetSentMessage[] = [];
  const workbook = {save: () => ({id: "u", sheetOrder: ["s"], sheets: {s: {id: "s"}}})};
  const api = {
    getWorkbook: () => workbook,
    createWorkbook: () => workbook,
    disposeUnit: () => true,
    syncExecuteCommand: () => true,
  };
  const history = {_getUndoStack: () => [], _getRedoStack: () => [], _updateStatus: () => {}};
  const univer = {__getInjector: () => ({get: () => history})};
  const sync = new SheetSync(
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stand-ins for Univer.
    univer as unknown as Univer,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- stand-ins for Univer.
    api as unknown as FUniver,
    "u",
    message => sent.push(message),
    {
      onRemoteApplied: () => {},
      onPendingChange: () => {},
      onTooBig: () => {},
      onWorkbookLoaded: () => {},
      onResync: () => {},
      onProblem: () => {},
    }
  );
  const checksums = () => sent.filter(m => m.type === "checksum");
  return {sync, checksums};
}

describe("drift check", () => {
  afterEach(() => vi.useRealTimers());
  test("once the sheet goes quiet, its fingerprint is compared, once", async () => {
    vi.useFakeTimers();
    const {sync, checksums} = syncWithSentMessages();
    sync.handle({type: "init", snapshot: null, entries: [], caughtUp: false, peers: []});
    sync.handle({type: "entry", ...entry(1, "t1", [set(0, "a")])});
    sync.handle({type: "entry", ...entry(2, "t2", [set(1, "b")])});
    await vi.advanceTimersByTimeAsync(QUIET_CHECK_MS - 1000);
    expect(checksums()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(QUIET_CHECK_MS * 2);
    // The fingerprint is worked out asynchronously.
    vi.useRealTimers();
    await vi.waitFor(() => expect(checksums()).toHaveLength(1));
    expect(checksums()).toEqual([{type: "checksum", seq: 2, hash: expect.any(String)}]);
    sync.dispose();
  });
  test("an entry arriving restarts the wait, and closing the sheet stops it", async () => {
    vi.useFakeTimers();
    const {sync, checksums} = syncWithSentMessages();
    sync.handle({type: "init", snapshot: null, entries: [], caughtUp: false, peers: []});
    sync.handle({type: "entry", ...entry(1, "t1", [set(0, "a")])});
    await vi.advanceTimersByTimeAsync(QUIET_CHECK_MS - 1000);
    sync.handle({type: "entry", ...entry(2, "t2", [set(1, "b")])});
    await vi.advanceTimersByTimeAsync(QUIET_CHECK_MS - 1000);
    sync.dispose();
    await vi.advanceTimersByTimeAsync(QUIET_CHECK_MS);
    vi.useRealTimers();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(checksums()).toEqual([]);
  });
});
