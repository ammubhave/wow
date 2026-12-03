import {describe, expect, test} from "vite-plus/test";

import type {SheetMutation} from "@/server/do/sheet";

import {transform} from "./sheet-ot";

/**
 * Randomized convergence checks: two people make a few edits each to the same sheet at once, and
 * whichever order the room puts them in, applying one person's edits then the other's (rewritten
 * by `transform`) must end with the same sheet both ways. The sheet here is a small model of a
 * worksheet that applies each mutation the way Univer does.
 */

type Cell = string | null;
type Sheet = {cells: Cell[][]; heights: (number | null)[]; widths: (number | null)[]};
type Range = {startRow: number; endRow: number; startColumn: number; endColumn: number};
type Matrix = Record<string, Record<string, {v?: string} | null>>;

const U = {unitId: "u", subUnitId: "s"};
const range = (startRow: number, endRow: number, startColumn: number, endColumn: number) => ({
  startRow,
  endRow,
  startColumn,
  endColumn,
  rangeType: 0,
});
const rows = (start: number, end: number) => ({...range(start, end, 0, 25), rangeType: 1});
const cols = (start: number, end: number) => ({...range(0, 999, start, end), rangeType: 2});

const copy = (s: Sheet): Sheet => ({
  cells: s.cells.map(row => [...row]),
  heights: [...s.heights],
  widths: [...s.widths],
});

/** Moves `count` items from `from` to before the item at `to`, as Univer's moveMatrixArray. */
function moveItems(items: unknown[], from: number, count: number, to: number) {
  if (to >= from && to <= from + count) throw new Error("move into itself");
  if (from + count > items.length || to > items.length) throw new Error("move out of range");
  const block = items.splice(from, count);
  items.splice(to < from ? to : to - count, 0, ...block);
}

/** A mutation's params, read as the shapes this model makes. */
function params(m: SheetMutation) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only mutations made here.
  return m.params as {
    range: Range;
    sourceRange: Range;
    targetRange: Range;
    cellValue: Matrix;
    order: Record<string, number>;
    from: {subUnitId: string; value: Matrix};
    to: {subUnitId: string; value: Matrix};
    ranges: Range[];
    rowHeight: number | Record<string, number>;
    colWidth: number | Record<string, number>;
  };
}

function apply(s: Sheet, m: SheetMutation) {
  const p = params(m);
  const width = s.widths.length;
  const cell = (r: number, c: number) => {
    if (r < 0 || r >= s.cells.length || c < 0 || c >= width) throw new Error(`cell ${r},${c}`);
    return s.cells[r]!;
  };
  switch (m.id) {
    case "sheet.mutation.insert-row": {
      const {startRow, endRow} = p.range;
      if (startRow > s.cells.length) throw new Error("insert out of range");
      const added = Array.from({length: endRow - startRow + 1}, () =>
        Array<Cell>(width).fill(null)
      );
      s.cells.splice(startRow, 0, ...added);
      s.heights.splice(startRow, 0, ...added.map(() => null));
      return;
    }
    case "sheet.mutation.remove-rows": {
      const {startRow, endRow} = p.range;
      if (endRow >= s.cells.length) throw new Error("remove out of range");
      s.cells.splice(startRow, endRow - startRow + 1);
      s.heights.splice(startRow, endRow - startRow + 1);
      return;
    }
    case "sheet.mutation.insert-col": {
      const {startColumn, endColumn} = p.range;
      if (startColumn > width) throw new Error("insert out of range");
      const added = Array<Cell>(endColumn - startColumn + 1).fill(null);
      for (const row of s.cells) row.splice(startColumn, 0, ...added);
      s.widths.splice(startColumn, 0, ...added.map(() => null));
      return;
    }
    case "sheet.mutation.remove-col": {
      const {startColumn, endColumn} = p.range;
      if (endColumn >= width) throw new Error("remove out of range");
      for (const row of s.cells) row.splice(startColumn, endColumn - startColumn + 1);
      s.widths.splice(startColumn, endColumn - startColumn + 1);
      return;
    }
    case "sheet.mutation.move-rows": {
      const {startRow, endRow} = p.sourceRange;
      moveItems(s.cells, startRow, endRow - startRow + 1, p.targetRange.startRow);
      moveItems(s.heights, startRow, endRow - startRow + 1, p.targetRange.startRow);
      return;
    }
    case "sheet.mutation.move-columns": {
      const {startColumn, endColumn} = p.sourceRange;
      const count = endColumn - startColumn + 1;
      for (const row of s.cells) moveItems(row, startColumn, count, p.targetRange.startColumn);
      moveItems(s.widths, startColumn, count, p.targetRange.startColumn);
      return;
    }
    case "sheet.mutation.set-range-values":
      for (const [r, row] of Object.entries(p.cellValue)) {
        for (const [c, value] of Object.entries(row)) {
          if (value === null) cell(+r, +c)[+c] = null;
          else if (value.v !== undefined) cell(+r, +c)[+c] = value.v;
        }
      }
      return;
    case "sheet.mutation.reorder-range": {
      // Each row in `order` takes the cells (in the range's columns) of the row it names.
      const taken: [number, number, Cell][] = [];
      for (let r = p.range.startRow; r <= p.range.endRow; r++) {
        const from = p.order[r];
        if (from === undefined) continue;
        for (let c = p.range.startColumn; c <= p.range.endColumn; c++) {
          cell(r, c);
          taken.push([r, c, cell(from, c)[c]!]);
        }
      }
      for (const [r, c, value] of taken) s.cells[r]![c] = value;
      return;
    }
    case "sheet.mutation.move-range":
      for (const part of [p.from, p.to]) {
        for (const [r, row] of Object.entries(part.value)) {
          for (const [c, value] of Object.entries(row)) cell(+r, +c)[+c] = value?.v ?? null;
        }
      }
      return;
    case "sheet.mutation.set-worksheet-row-height":
    case "sheet.mutation.set-worksheet-col-width": {
      const isRow = m.id === "sheet.mutation.set-worksheet-row-height";
      const sizes = isRow ? s.heights : s.widths;
      const values = isRow ? p.rowHeight : p.colWidth;
      for (const r of p.ranges) {
        const [start, end] = isRow ? [r.startRow, r.endRow] : [r.startColumn, r.endColumn];
        for (let i = start; i <= end; i++) {
          const size = typeof values === "number" ? values : values[i];
          if (size === undefined) continue;
          if (i >= sizes.length) throw new Error("size out of range");
          sizes[i] = size;
        }
      }
      return;
    }
    default:
      throw new Error(m.id);
  }
}

/** A small seeded random number generator, so failures can be replayed. */
function random(seed: number) {
  let state = seed;
  return (n: number) => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state % n;
  };
}

type Kind = "rows" | "cols" | "moveRows" | "moveCols" | "sort" | "cut" | "sizes" | "set";

/** A random mutation that can be made on `s`, as the sheet's UI would make it. */
function randomEdit(s: Sheet, tag: string, kinds: Set<Kind>, rnd: (n: number) => number) {
  const height = s.cells.length;
  const width = s.widths.length;
  for (;;) {
    const k = rnd(13);
    if (k === 0 && kinds.has("rows")) {
      const at = rnd(height + 1);
      return {id: "sheet.mutation.insert-row", params: {...U, range: rows(at, at + rnd(2))}};
    }
    if (k === 1 && kinds.has("rows") && height > 3) {
      const start = rnd(height);
      const end = Math.min(height - 1, start + rnd(3));
      return {id: "sheet.mutation.remove-rows", params: {...U, range: rows(start, end)}};
    }
    if (k === 2 && kinds.has("cols")) {
      const at = rnd(width + 1);
      return {id: "sheet.mutation.insert-col", params: {...U, range: cols(at, at)}};
    }
    if (k === 3 && kinds.has("cols") && width > 2) {
      const at = rnd(width);
      return {id: "sheet.mutation.remove-col", params: {...U, range: cols(at, at)}};
    }
    if ((k === 4 && kinds.has("moveRows")) || (k === 5 && kinds.has("moveCols"))) {
      const isRows = k === 4;
      const length = isRows ? height : width;
      if (length < 3) continue;
      const start = rnd(length - 1);
      const end = Math.min(length - 1, start + rnd(2));
      const to = rnd(length + 1);
      if (to >= start && to <= end + 1) continue;
      const span = isRows ? rows : cols;
      return {
        id: isRows ? "sheet.mutation.move-rows" : "sheet.mutation.move-columns",
        params: {...U, sourceRange: span(start, end), targetRange: span(to, to + end - start)},
      };
    }
    if (k === 6 && kinds.has("sort") && height > 1) {
      const top = rnd(height - 1);
      const bottom = Math.min(height - 1, top + 1 + rnd(4));
      const left = rnd(width);
      const right = Math.min(width - 1, left + rnd(3));
      const sources = Array.from({length: bottom - top + 1}, (_, i) => top + i);
      for (let i = sources.length - 1; i > 0; i--) {
        const j = rnd(i + 1);
        [sources[i], sources[j]] = [sources[j]!, sources[i]!];
      }
      const order = Object.fromEntries(sources.map((from, i) => [top + i, from]));
      return {
        id: "sheet.mutation.reorder-range",
        params: {...U, range: range(top, bottom, left, right), order},
      };
    }
    if (k === 7 && kinds.has("cut")) {
      const h = 1 + rnd(2);
      const w = 1 + rnd(2);
      if (h > height || w > width) continue;
      const r0 = rnd(height - h + 1);
      const c0 = rnd(width - w + 1);
      const toRow = rnd(height - h + 1);
      const toCol = rnd(width - w + 1);
      const from: Matrix = {};
      const to: Matrix = {};
      for (let i = 0; i < h; i++) {
        for (let j = 0; j < w; j++) {
          (from[r0 + i] ??= {})[c0 + j] = null;
          const value = s.cells[r0 + i]![c0 + j]!;
          (to[toRow + i] ??= {})[toCol + j] = value === null ? null : {v: value};
        }
      }
      return {
        id: "sheet.mutation.move-range",
        params: {
          unitId: "u",
          fromRange: range(r0, r0 + h - 1, c0, c0 + w - 1),
          toRange: range(toRow, toRow + h - 1, toCol, toCol + w - 1),
          from: {subUnitId: "s", value: from},
          to: {subUnitId: "s", value: to},
        },
      };
    }
    if (k === 8 && kinds.has("sizes")) {
      const r = rnd(height);
      return {
        id: "sheet.mutation.set-worksheet-row-height",
        params: {...U, ranges: [range(r, r, 0, 25)], rowHeight: {[r]: 10 + rnd(1000)}},
      };
    }
    if (k === 9 && kinds.has("sizes")) {
      const c = rnd(width);
      return {
        id: "sheet.mutation.set-worksheet-col-width",
        params: {...U, ranges: [range(0, 999, c, c)], colWidth: 10 + rnd(1000)},
      };
    }
    if (k >= 10 && kinds.has("set")) {
      const cells: Matrix = {};
      for (let i = 0; i <= rnd(2); i++) {
        (cells[rnd(height)] ??= {})[rnd(width)] = rnd(6) === 0 ? null : {v: `${tag}.${i}`};
      }
      return {id: "sheet.mutation.set-range-values", params: {...U, cellValue: cells}};
    }
  }
}

/** Someone's `count` edits in a row, each made on the sheet as the ones before left it. */
function edits(
  base: Sheet,
  count: number,
  tag: string,
  kinds: Set<Kind>,
  rnd: (n: number) => number
) {
  const s = copy(base);
  return Array.from({length: count}, (_, i) => {
    const m: SheetMutation = randomEdit(s, `${tag}${i}`, kinds, rnd);
    apply(s, m);
    return m;
  });
}

function sheet(height: number, width: number): Sheet {
  return {
    cells: Array.from({length: height}, (_row, r) =>
      Array.from({length: width}, (_cell, c) => ((r * width + c) % 3 === 0 ? null : `${r}.${c}`))
    ),
    heights: Array.from({length: height}, (_, r) => r),
    widths: Array.from({length: width}, (_, c) => c),
  };
}

/** Cases where the two orders differ (or `transform` or a rewritten edit fails), up to 3. */
function divergences(kinds: Kind[], seed: number, cases: number) {
  const rnd = random(seed);
  const set = new Set(kinds);
  const found: unknown[] = [];
  for (let i = 0; i < cases && found.length < 3; i++) {
    const base = sheet(6 + rnd(4), 3 + rnd(3));
    const a = edits(base, 1 + rnd(4), "a", set, rnd);
    const b = edits(base, 1 + rnd(4), "b", set, rnd);
    for (const aFirst of [false, true]) {
      try {
        const [a2, b2] = transform(a, b, aFirst);
        const viaB = copy(base);
        for (const m of [...b, ...a2]) apply(viaB, m);
        const viaA = copy(base);
        for (const m of [...a, ...b2]) apply(viaA, m);
        if (JSON.stringify(viaA) !== JSON.stringify(viaB)) found.push({aFirst, a, b, viaA, viaB});
      } catch (error) {
        found.push({aFirst, a, b, error: String(error)});
      }
    }
  }
  return found;
}

describe("concurrent edits converge whatever the room's order", () => {
  const suites: [string, Kind[]][] = [
    ["cell writes and rows and columns inserted or removed", ["rows", "cols", "set"]],
    ["rows moved", ["rows", "moveRows", "set"]],
    ["columns moved", ["cols", "moveCols", "set"]],
    ["sorts", ["rows", "cols", "sort", "set"]],
    ["sorts and moves", ["moveRows", "moveCols", "sort", "set"]],
    ["cut and paste", ["rows", "cols", "cut", "set"]],
    ["row heights and column widths", ["rows", "cols", "moveRows", "sizes"]],
    ["everything", ["rows", "cols", "moveRows", "moveCols", "sort", "cut", "sizes", "set"]],
  ];
  for (const [name, kinds] of suites) {
    test(name, () => {
      expect(divergences(kinds, 7, 3000)).toEqual([]);
    });
  }
});
