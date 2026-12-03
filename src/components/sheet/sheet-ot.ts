import {adjustRangeOnMutation} from "@univerjs/preset-sheets-core";
import {type IRange, RANGE_TYPE} from "@univerjs/presets";

import type {SheetRange} from "@/server/do/sheet";
import type {SheetMutation} from "@/server/do/sheet";

import {shiftFormula} from "./formula-refs";

type MoveMutation = Parameters<typeof adjustRangeOnMutation>[1];

/**
 * Operational transformation for Univer mutations, so concurrent edits converge.
 *
 * `transform(a, b, aFirst)` rewrites `a` so it can be applied *after* `b`, when both were made
 * against the same sheet: e.g. a value typed into A5 while a teammate inserted a row above it
 * lands in A6. Only structural mutations (inserting, removing or moving rows, columns or ranges,
 * and removing a sheet) move things; every other mutation just has its positions mapped through
 * them. `aFirst` breaks ties (two inserts at the same row, two writes of the same cell): the
 * room's order decides.
 */

const INSERT_ROW = "sheet.mutation.insert-row";
const INSERT_COL = "sheet.mutation.insert-col";
const REMOVE_ROWS = "sheet.mutation.remove-rows";
const REMOVE_COL = "sheet.mutation.remove-col";
const MOVE_ROWS = "sheet.mutation.move-rows";
const MOVE_COLS = "sheet.mutation.move-columns";
const MOVE_RANGE = "sheet.mutation.move-range";
const REMOVE_SHEET = "sheet.mutation.remove-sheet";

type Axis = "row" | "col";
type Span = {start: number; end: number};

type Structural =
  | {kind: "insert"; axis: Axis; at: number; count: number}
  | {kind: "remove"; axis: Axis; start: number; end: number}
  | {kind: "move"; mutation: MoveMutation; rows?: RowMove}
  | {kind: "removeSheet"};

/**
 * A move of whole rows (or columns): the ones in `from` are taken out and put back before the row
 * that was at `to` (as Univer's moveMatrixArray does), so `to` is outside `from`.
 */
type RowMove = {axis: Axis; from: Span; to: number};

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isRange(value: unknown): value is IRange {
  return (
    isObj(value) &&
    typeof value.startRow === "number" &&
    typeof value.endRow === "number" &&
    typeof value.startColumn === "number" &&
    typeof value.endColumn === "number"
  );
}

const paramsOf = (m: SheetMutation): Obj => (isObj(m.params) ? m.params : {});
const subUnitOf = (m: SheetMutation) => {
  const params = paramsOf(m);
  if (typeof params.subUnitId === "string") return params.subUnitId;
  // move-range names its sheets inside `from`/`to`.
  if (isObj(params.from) && typeof params.from.subUnitId === "string") return params.from.subUnitId;
  // Notes name their sheet `sheetId`.
  if (typeof params.sheetId === "string") return params.sheetId;
  return undefined;
};

function rangeParam(m: SheetMutation): IRange | undefined {
  const range = paramsOf(m).range;
  return isRange(range) ? range : undefined;
}

const spanOf = (range: IRange, axis: Axis): Span =>
  axis === "row"
    ? {start: range.startRow, end: range.endRow}
    : {start: range.startColumn, end: range.endColumn};

/** How `m` moves positions, if it does. */
function structural(m: SheetMutation): Structural | undefined {
  const range = rangeParam(m);
  switch (m.id) {
    case INSERT_ROW:
    case INSERT_COL: {
      if (!range) return undefined;
      const axis = m.id === INSERT_ROW ? "row" : "col";
      const span = spanOf(range, axis);
      return {kind: "insert", axis, at: span.start, count: span.end - span.start + 1};
    }
    case REMOVE_ROWS:
    case REMOVE_COL: {
      if (!range) return undefined;
      const axis = m.id === REMOVE_ROWS ? "row" : "col";
      return {kind: "remove", axis, ...spanOf(range, axis)};
    }
    case MOVE_ROWS:
    case MOVE_COLS:
    case MOVE_RANGE: {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Univer's own mutation JSON.
      const move: Structural = {kind: "move", mutation: m as MoveMutation};
      const {sourceRange, targetRange} = paramsOf(m);
      if (m.id === MOVE_RANGE || !isRange(sourceRange) || !isRange(targetRange)) return move;
      const axis = m.id === MOVE_ROWS ? "row" : "col";
      return {
        ...move,
        rows: {axis, from: spanOf(sourceRange, axis), to: spanOf(targetRange, axis).start},
      };
    }
    case REMOVE_SHEET:
      return {kind: "removeSheet"};
    default:
      return undefined;
  }
}

/** A span after `b` (insert or remove along the same axis); null if it was removed entirely. */
function mapSpan(span: Span, b: Structural & {kind: "insert" | "remove"}): Span | null {
  if (b.kind === "insert") {
    if (b.at <= span.start) return {start: span.start + b.count, end: span.end + b.count};
    // Inserted inside the span: the span grows to include it (like a formula reference does).
    if (b.at <= span.end) return {start: span.start, end: span.end + b.count};
    return span;
  }
  const removedBefore = (p: number) => Math.max(0, Math.min(b.end, p) - b.start + 1);
  const start = span.start - removedBefore(span.start - 1);
  const end = span.end - removedBefore(span.end);
  return end < start ? null : {start, end};
}

/** Where row (or column) `p` ends up after `move`. */
function movedIndex(p: number, {from, to}: RowMove): number {
  const count = from.end - from.start + 1;
  if (p >= from.start && p <= from.end) {
    return (to < from.start ? to : to - count) + p - from.start;
  }
  if (to < from.start) return p >= to && p < from.start ? p + count : p;
  return p > from.end && p < to ? p - count : p;
}

/** Whether `move` leaves every row where it was (its rows go back where they came from). */
const movesNothing = ({from, to}: RowMove) => to >= from.start && to <= from.end + 1;

/**
 * Rows inserted before row `at`, after `move`. They stay before the row they were inserted
 * above, so rows inserted inside the moved rows go with them. Rows inserted right above the moved
 * rows stay where those were, like rows inserted right below them, rather than going along.
 */
function insertedAt(at: number, move: RowMove): number {
  const {from} = move;
  if (at > from.start && at <= from.end) return movedIndex(at, move);
  return movedIndex(at === from.start ? from.end + 1 : at, move);
}

/**
 * Rows `start`..`end` after `move`, as runs of adjacent rows from the bottom up (so removing them
 * in order doesn't shift the ones still to remove): the move may have split them up.
 */
function movedRuns(start: number, end: number, move: RowMove): Span[] {
  const rows: number[] = [];
  for (let r = start; r <= end; r++) rows.push(movedIndex(r, move));
  rows.sort((x, y) => y - x);
  const runs: Span[] = [];
  for (const r of rows) {
    const last = runs.at(-1);
    if (last && last.start === r + 1) last.start = r;
    else runs.push({start: r, end: r});
  }
  return runs;
}

/** A range after `b`; null if every cell of it was removed. */
export function mapRange(range: IRange, b: Structural): IRange | null {
  if (b.kind === "removeSheet") return null;
  if (b.kind === "move") return adjustRangeOnMutation(range, b.mutation) ?? null;
  const type = range.rangeType ?? RANGE_TYPE.NORMAL;
  // A whole row isn't changed by inserting columns (and a whole column by inserting rows).
  if (type === RANGE_TYPE.ALL) return range;
  if (b.axis === "row" && type === RANGE_TYPE.COLUMN) return range;
  if (b.axis === "col" && type === RANGE_TYPE.ROW) return range;
  const span = mapSpan(spanOf(range, b.axis), b);
  if (!span) return null;
  return b.axis === "row"
    ? {...range, startRow: span.start, endRow: span.end}
    : {...range, startColumn: span.start, endColumn: span.end};
}

const isIndexKey = (key: string) => /^\d+$/.test(key);

/** `{row: {col: value}}`, as Univer's cell matrices are stored. */
function isMatrix(value: unknown): value is Record<string, Obj> {
  if (!isObj(value)) return false;
  const rows = Object.entries(value);
  return rows.length > 0 && rows.every(([key, row]) => isIndexKey(key) && isObj(row));
}

/** Moves every cell of a matrix through `b`, dropping cells that were removed. */
function mapMatrix(matrix: Record<string, Obj>, b: Structural): Record<string, Obj> {
  const out: Record<string, Obj> = {};
  for (const [rowKey, row] of Object.entries(matrix)) {
    for (const [colKey, cell] of Object.entries(row)) {
      const r = Number(rowKey);
      const c = Number(colKey);
      const mapped = mapRange({startRow: r, endRow: r, startColumn: c, endColumn: c}, b);
      if (!mapped) continue;
      (out[mapped.startRow] ??= {})[mapped.startColumn] = cell;
    }
  }
  return out;
}

/** Row (or column) `index` after `b`; null if it was removed. */
function mapIndex(index: number, axis: Axis, b: Structural): number | null {
  const mapped = mapRange(
    axis === "row"
      ? {startRow: index, endRow: index, startColumn: 0, endColumn: 0, rangeType: RANGE_TYPE.ROW}
      : {
          startRow: 0,
          endRow: 0,
          startColumn: index,
          endColumn: index,
          rangeType: RANGE_TYPE.COLUMN,
        },
    b
  );
  if (!mapped) return null;
  return axis === "row" ? mapped.startRow : mapped.startColumn;
}

/**
 * Params keyed by row (or column) number, e.g. set-worksheet-row-height's `rowHeight: {5: 40}`
 * (a single number applies to every row in its `ranges`, which are mapped anyway).
 */
const INDEX_KEYED: Record<string, Axis> = {
  rowHeight: "row",
  autoHeightInfo: "row",
  rowData: "row",
  colWidth: "col",
  columnData: "col",
};

function mapIndexKeys(value: Obj, axis: Axis, b: Structural): Obj {
  const out: Obj = {};
  for (const [key, v] of Object.entries(value)) {
    const mapped = mapIndex(Number(key), axis, b);
    if (mapped !== null) out[mapped] = v;
  }
  return out;
}

/**
 * Mutations that name a cell by `row` and `col` (or `column`) instead of by range: notes and
 * links, which Univer keeps apart from the cells. These are where in the params ("" is the params
 * themselves). Univer moves the notes and links a client already has when a teammate's insert or
 * delete arrives, so only these, made at the same time, need moving.
 */
const CELL_POSITIONS: Record<string, string[]> = {
  "sheet.mutation.update-note": [""],
  "sheet.mutation.remove-note": [""],
  "sheet.mutation.toggle-note-popup": [""],
  "sheet.mutation.update-note-position": ["", "newPosition"],
  "sheets.mutation.add-hyper-link": ["link"],
  "sheets.mutation.update-hyper-link-ref": [""],
  "sheets.mutation.update-rich-hyper-link": [""],
};

/** A `{row, col}` (or `{row, column}`) after `b`; null if its cell was removed. */
function mapCell(cell: Obj, b: Structural): Obj | null {
  const colKey = "col" in cell ? "col" : "column";
  const r = cell.row;
  const c = cell[colKey];
  // Some name the note or link by id alone.
  if (typeof r !== "number" || typeof c !== "number") return cell;
  const mapped = mapRange({startRow: r, endRow: r, startColumn: c, endColumn: c}, b);
  return mapped && {...cell, row: mapped.startRow, [colKey]: mapped.startColumn};
}

/** Moves the cells a note or link mutation names; null if one was removed (nothing to act on). */
function mapCellPositions(id: string, params: Obj, b: Structural): Obj | null {
  let out = params;
  for (const path of CELL_POSITIONS[id] ?? []) {
    const cell = path === "" ? out : out[path];
    if (!isObj(cell)) continue;
    const mapped = mapCell(cell, b);
    if (!mapped) return null;
    out = path === "" ? mapped : {...out, [path]: mapped};
  }
  return out;
}

/**
 * Maps every position inside a mutation's params through `b`: ranges (`range`, `ranges`,
 * `sourceRange`...) and cell matrices (`cellValue`, `value`). Returns null when the mutation's
 * main range (`range`) is gone, since it would then have nothing to act on.
 */
function mapParams(value: unknown, b: Structural, key = ""): unknown {
  if (isRange(value)) {
    const mapped = mapRange(value, b);
    return mapped ?? (key === "range" ? null : undefined);
  }
  if (key === "rowsAutoHeightInfo" && Array.isArray(value)) {
    // set-worksheet-row-auto-height: `[{row, autoHeight}]`; rows that were removed are dropped.
    return value.flatMap(item => {
      if (!isObj(item) || typeof item.row !== "number") return [item];
      const mapped = mapIndex(item.row, "row", b);
      return mapped === null ? [] : [{...item, row: mapped}];
    });
  }
  if (Array.isArray(value)) {
    return value.map(item => mapParams(item, b)).filter(item => item !== undefined);
  }
  if (isMatrix(value) && (key === "cellValue" || key === "value")) return mapMatrix(value, b);
  const axis = INDEX_KEYED[key];
  if (axis && isObj(value) && Object.keys(value).every(isIndexKey)) {
    return mapIndexKeys(value, axis, b);
  }
  if (isObj(value)) {
    const out: Obj = {};
    for (const [k, v] of Object.entries(value)) {
      const mapped = mapParams(v, b, k);
      if (mapped === null && k === "range") return null;
      if (mapped !== undefined) out[k] = mapped;
    }
    return out;
  }
  return value;
}

function withRange(m: SheetMutation, range: IRange): SheetMutation {
  return {id: m.id, params: {...paramsOf(m), range}};
}

/** Looks up a sheet's id by the name a formula uses for it (set by the workbook's SheetSync). */
let sheetIdByName: (name: string) => string | undefined = () => undefined;
export function setSheetNameResolver(resolve: (name: string) => string | undefined) {
  sheetIdByName = resolve;
}

/**
 * Moves the references in the formulas a mutation writes (cells in `cellValue`, on sheet
 * `cellSheet`) through `b`, which changed sheet `movedSheet`.
 */
function shiftFormulas(m: SheetMutation, cellSheet: string, movedSheet: string, b: Structural) {
  const params = paramsOf(m);
  if (!isMatrix(params.cellValue)) return m;
  const cells: Record<string, Obj> = {};
  for (const [rowKey, row] of Object.entries(params.cellValue)) {
    const out: Obj = {};
    for (const [colKey, cell] of Object.entries(row)) {
      out[colKey] =
        isObj(cell) && typeof cell.f === "string"
          ? {
              ...cell,
              f: shiftFormula(cell.f, cellSheet, movedSheet, r => mapRange(r, b), sheetIdByName),
            }
          : cell;
    }
    cells[rowKey] = out;
  }
  return {id: m.id, params: {...params, cellValue: cells}};
}

/** Looks up a cell style the workbook stores by id (`s` may name one instead of spelling it out). */
let styleById: (id: string) => unknown = () => undefined;
export function setStyleResolver(resolve: (id: string) => unknown) {
  styleById = resolve;
}

const SET_RANGE_VALUES = "sheet.mutation.set-range-values";

/**
 * The parts of a cell Univer's set-range-values writes independently (see its `mergeCellData`):
 * keys a cell write leaves out are kept. `s` (style) is merged key by key, `custom` is replaced
 * whole, and the rest are the cell's content, which go together (a new `v` drops the old rich
 * text `p`, a new `f` its cached result, and so on).
 */
const CUSTOM = "custom";
const STYLE = "s";
const BORDER = "bd";
/** What a cell's content is cleared with (as Univer's own "clear contents" does). */
const CLEARED_CONTENT = {v: null, t: null, f: null, si: null, p: null};

const writesContent = (cell: Obj) => Object.keys(cell).some(k => k !== STYLE && k !== CUSTOM);

/** A style (`s`) as an object, if it is one or names one the workbook has. */
function styleObject(style: unknown): Obj | undefined {
  const found = typeof style === "string" ? styleById(style) : style;
  return isObj(found) ? found : undefined;
}

/**
 * The style `a` writes (merging unless `aOverrides`) minus what `b`'s later style write sets
 * anyway; undefined if nothing of it is left.
 */
function styleAfter(aStyle: unknown, aOverrides: boolean, bStyle: unknown, bOverrides: boolean) {
  // `b` replaces the whole style (or clears it): nothing of `a`'s shows.
  if (bOverrides || bStyle === null) return undefined;
  const bs = styleObject(bStyle);
  // A style this workbook can't look up: `b` may set any of its keys, so it wins outright.
  if (!bs) return undefined;
  if (aStyle === null) {
    // `a` cleared the style, then `b` set some of it: the keys `b` sets win. (The old style's
    // other keys, which `a` cleared, can't be cleared from here without knowing them.)
    return undefined;
  }
  const as = styleObject(aStyle);
  if (!as) return undefined;
  if (aOverrides) {
    // `a` replaces the whole style: replace it with `a`'s, then `b`'s merged on top.
    const merged: Obj = {...as, ...bs};
    const aBorder = as[BORDER];
    const bBorder = bs[BORDER];
    if (isObj(aBorder) && isObj(bBorder)) merged[BORDER] = {...aBorder, ...bBorder};
    return merged;
  }
  const out: Obj = {};
  for (const [key, value] of Object.entries(as)) {
    if (!(key in bs)) {
      out[key] = value;
    } else if (key === BORDER && isObj(value) && isObj(bs[BORDER])) {
      // Borders merge side by side too.
      const sides = bs[BORDER];
      const left = Object.fromEntries(Object.entries(value).filter(([side]) => !(side in sides)));
      if (Object.keys(left).length > 0) out[key] = left;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * `a`'s cell write minus what `b`'s write of the same cell, applied after it, sets anyway (so
 * applying `b` then this ends the same as `a` then `b`); undefined if nothing of it is left.
 */
function cellAfter(a: unknown, aOverrides: boolean, b: unknown, bOverrides: boolean): unknown {
  // `b` deletes the cell: whatever `a` wrote is gone.
  if (!isObj(b)) return undefined;
  // `a` deletes the cell, then `b` writes some of it: clear only what `b` doesn't write.
  const aCell: Obj = isObj(a) ? a : {...CLEARED_CONTENT, [CUSTOM]: null, [STYLE]: null};
  const out: Obj = {};
  const bContent = writesContent(b);
  for (const [key, value] of Object.entries(aCell)) {
    if (key === STYLE) {
      if (!(STYLE in b)) {
        out[key] = value;
      } else {
        const style = styleAfter(value, aOverrides, b[STYLE], bOverrides);
        if (style !== undefined) out[key] = style;
      }
    } else if (key === CUSTOM) {
      if (!(CUSTOM in b)) out[key] = value;
    } else if (!bContent) {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Two cell writes (set-range-values) to the same sheet: the room's order decides what each cell
 * ends up as, cell by cell and part by part. The later write (`b` unless `aFirst`) keeps
 * everything; the earlier one (`a` if `aFirst`) loses what the later one also writes, since the
 * later one would have overwritten it. So someone whose own write is still unconfirmed keeps
 * seeing it when a teammate's earlier write of the same cell arrives, as everyone else will.
 */
function transformCells(a: SheetMutation, b: SheetMutation, aFirst: boolean): SheetMutation[] {
  if (!aFirst) return [a];
  const aParams = paramsOf(a);
  const bParams = paramsOf(b);
  if (aParams.unitId !== bParams.unitId || subUnitOf(a) !== subUnitOf(b)) return [a];
  const aCells = aParams.cellValue;
  const bCells = bParams.cellValue;
  if (!isObj(aCells) || !isObj(bCells)) return [a];
  const aOverrides = aParams.isOverrideStyle === true;
  const bOverrides = bParams.isOverrideStyle === true;
  let changed = false;
  const cells: Obj = {};
  for (const [rowKey, row] of Object.entries(aCells)) {
    const bRow = bCells[rowKey];
    if (!isObj(row) || !isObj(bRow)) {
      cells[rowKey] = row;
      continue;
    }
    const out: Obj = {};
    for (const [colKey, cell] of Object.entries(row)) {
      if (!(colKey in bRow)) {
        out[colKey] = cell;
        continue;
      }
      changed = true;
      const left = cellAfter(cell, aOverrides, bRow[colKey], bOverrides);
      if (left !== undefined) out[colKey] = left;
    }
    if (Object.keys(out).length > 0) cells[rowKey] = out;
  }
  if (!changed) return [a];
  if (Object.keys(cells).length === 0) return [];
  return [{id: a.id, params: {...aParams, cellValue: cells}}];
}

/**
 * A move of whole rows (`a`, moving `move`) rewritten to apply after a teammate inserted or removed
 * rows `b`. The moved rows are the same rows (new ones inserted among them go along), and they
 * still go right before the row they were moving to; if that row was removed, before the first
 * row after it that's left, which is where it was.
 */
function transformMove(
  a: SheetMutation,
  move: RowMove,
  b: Structural & {kind: "insert" | "remove"}
): SheetMutation[] {
  const from = mapSpan(move.from, b);
  const to =
    b.kind === "insert"
      ? // Rows inserted right where the moved rows go stay below them: after the move, they're
        // still right above the row they were inserted above (see insertedAt).
        move.to + (b.at < move.to ? b.count : 0)
      : move.to - Math.max(0, Math.min(b.end, move.to - 1) - b.start + 1);
  // Every moved row was removed, or what's left is already where it was going (moving it "into
  // itself" would throw).
  if (!from || movesNothing({axis: move.axis, from, to})) return [];
  return [moveMutation(a, {axis: move.axis, from, to})];
}

/** A row (or column) move mutation like `m` (same sheet), moving `move`. */
function moveMutation(m: SheetMutation, move: RowMove): SheetMutation {
  const params = paramsOf(m);
  const count = move.from.end - move.from.start + 1;
  const set = (range: unknown, start: number, end: number) =>
    move.axis === "row"
      ? {...(isObj(range) ? range : {}), startRow: start, endRow: end}
      : {...(isObj(range) ? range : {}), startColumn: start, endColumn: end};
  return {
    id: m.id,
    params: {
      ...params,
      sourceRange: set(params.sourceRange, move.from.start, move.from.end),
      targetRange: set(params.targetRange, move.to, move.to + count - 1),
    },
  };
}

/** Rows (by what they were before any move) after moving rows `move`. */
function applyMove(rows: number[], {from, to}: RowMove): number[] {
  const block = rows.slice(from.start, from.end + 1);
  const rest = [...rows.slice(0, from.start), ...rows.slice(from.end + 1)];
  const at = to < from.start ? to : to - block.length;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

/**
 * The moves that take rows `group` (wherever they are now in `rows`) and put them right before row
 * `before`, keeping their order: each run of them that's together is moved there in turn, after
 * the ones already there. Never a move "into itself" (Univer throws on those).
 */
function gather(rows: number[], group: Set<number>, before: number, axis: Axis): RowMove[] {
  const moves: RowMove[] = [];
  let current = rows;
  const runs: number[][] = [];
  rows.forEach((row, i) => {
    if (!group.has(row)) return;
    const last = runs.at(-1);
    if (last && last.at(-1) === rows[i - 1]) last.push(row);
    else runs.push([row]);
  });
  for (const run of runs) {
    const start = current.indexOf(run[0]!);
    const move: RowMove = {
      axis,
      from: {start, end: start + run.length - 1},
      to: current.indexOf(before),
    };
    if (movesNothing(move)) continue;
    moves.push(move);
    current = applyMove(current, move);
  }
  return moves;
}

/**
 * Two moves of whole rows (or columns) made at the same time, `a` rewritten to apply after `b`.
 * Both end with the later move's rows right before the row it was moving them to (wherever the
 * earlier move put that row), in their order: if `a` is the later one, it gathers its rows there
 * (they may no longer be together, so perhaps in several moves); if it's the earlier one, `b` is
 * undone, `a` done, and `b` redone on top the same way, which is how `b` is rewritten too.
 */
function transformMoves(
  a: SheetMutation,
  aMove: RowMove,
  b: SheetMutation,
  bMove: RowMove,
  aFirst: boolean
) {
  const highest = Math.max(aMove.from.end, aMove.to, bMove.from.end, bMove.to);
  const rows = Array.from({length: highest + 2}, (_, i) => i);
  const span = (move: RowMove) => new Set(rows.slice(move.from.start, move.from.end + 1));
  const afterB = applyMove(rows, bMove);
  if (!aFirst) {
    return gather(afterB, span(aMove), aMove.to, aMove.axis).map(move => moveMutation(a, move));
  }
  // `b` undone: its rows go back before the row that was after them.
  const undoB = gather(afterB, span(bMove), bMove.from.end + 1, bMove.axis);
  const redoB = gather(applyMove(rows, aMove), span(bMove), bMove.to, bMove.axis);
  return [
    ...undoB.map(move => moveMutation(b, move)),
    a,
    ...redoB.map(move => moveMutation(b, move)),
  ];
}

const sameSheet = (a: SheetMutation, b: SheetMutation) =>
  paramsOf(a).unitId === paramsOf(b).unitId && subUnitOf(a) === subUnitOf(b);

/** A set-range-values with its cells replaced (none left: nothing to do). */
function withCells(m: SheetMutation, cells: Record<string, Obj>): SheetMutation[] {
  return Object.keys(cells).length === 0
    ? []
    : [{id: m.id, params: {...paramsOf(m), cellValue: cells}}];
}

/** `range` with its rows (or columns) replaced by `span`. */
function withSpan<T extends object>(range: T, axis: Axis, span: Span) {
  return axis === "row"
    ? {...range, startRow: span.start, endRow: span.end}
    : {...range, startColumn: span.start, endColumn: span.end};
}

/** Runs of adjacent numbers (sorted, without repeats) as spans. */
function runsOf(numbers: Iterable<number>): Span[] {
  const runs: Span[] = [];
  for (const n of [...new Set(numbers)].toSorted((x, y) => x - y)) {
    const last = runs.at(-1);
    if (last && last.end === n - 1) last.end = n;
    else runs.push({start: n, end: n});
  }
  return runs;
}

// ---------------------------------------------------------------------------------------------
// Sorting a range (reorder-range): `order` says, for each row it changes, which row's cells (in
// the range's columns) it takes, by absolute row number: {5: 7} puts row 7's cells in row 5.
// Only the cells move: rows themselves, their heights, notes and merges stay where they are.

const REORDER_RANGE = "sheet.mutation.reorder-range";
const SET_NUMFMT = "sheet.mutation.set.numfmt";
const REMOVE_NUMFMT = "sheet.mutation.remove.numfmt";

/** A sort: the range's columns, and where each row's cells go (`to`) and come from (`from`). */
type Sort = {range: IRange; from: Map<number, number>; to: Map<number, number>};

/** The sort a mutation makes, if it's one that moves every row it takes cells from. */
function sortOf(m: SheetMutation): Sort | undefined {
  if (m.id !== REORDER_RANGE) return undefined;
  const {range, order} = paramsOf(m);
  if (!isRange(range) || !isObj(order)) return undefined;
  const from = new Map<number, number>();
  const to = new Map<number, number>();
  for (const [key, value] of Object.entries(order)) {
    if (!isIndexKey(key) || typeof value !== "number") return undefined;
    from.set(Number(key), value);
    to.set(value, Number(key));
  }
  // Univer's sorts always are: each row taken from is also given another row's cells.
  if (from.size !== to.size || [...to.keys()].some(row => !from.has(row))) return undefined;
  return {range, from, to};
}

function sortMutation(m: SheetMutation, range: IRange, from: Map<number, number>): SheetMutation {
  return {id: m.id, params: {...paramsOf(m), range, order: Object.fromEntries(from)}};
}

const inColumns = (c: number, range: IRange) => c >= range.startColumn && c <= range.endColumn;

/** Where the cell at row `r`, column `c` ends up after `sort`. */
function sortedRow(r: number, c: number, sort: Sort) {
  return inColumns(c, sort.range) ? (sort.to.get(r) ?? r) : r;
}

/** Whether `sort` moves the cells of row `r` (or puts other cells there). */
const sortMoves = (r: number, sort: Sort) => sort.from.has(r) && sort.from.get(r) !== r;

/** A cell write's cells, following them through a sort. */
function sortCells(m: SheetMutation, sort: Sort): SheetMutation[] {
  const cells = paramsOf(m).cellValue;
  if (!isMatrix(cells)) return [m];
  const out: Record<string, Obj> = {};
  for (const [rowKey, row] of Object.entries(cells)) {
    for (const [colKey, cell] of Object.entries(row)) {
      (out[sortedRow(Number(rowKey), Number(colKey), sort)] ??= {})[colKey] = cell;
    }
  }
  return withCells(m, out);
}

/** A range's cells, following them through a sort (it may come apart into several ranges). */
function sortRange(range: IRange, sort: Sort): IRange[] {
  const type = range.rangeType ?? RANGE_TYPE.NORMAL;
  const left = Math.max(range.startColumn, sort.range.startColumn);
  const right = Math.min(range.endColumn, sort.range.endColumn);
  const rows: number[] = [];
  for (let r = range.startRow; r <= range.endRow; r++) rows.push(r);
  // Whole rows or columns aren't split up (a whole column is the same in every row anyway).
  if (type !== RANGE_TYPE.NORMAL || left > right || !rows.some(r => sortMoves(r, sort))) {
    return [range];
  }
  const out: IRange[] = [];
  // The parts left and right of the sorted columns stay.
  if (range.startColumn < left) out.push({...range, endColumn: left - 1});
  if (range.endColumn > right) out.push({...range, startColumn: right + 1});
  for (const run of runsOf(rows.map(r => sort.to.get(r) ?? r))) {
    out.push({...range, startRow: run.start, endRow: run.end, startColumn: left, endColumn: right});
  }
  return out;
}

/** A number format change (kept in each cell's style, so it moves with the cells) after a sort. */
function sortNumfmt(m: SheetMutation, sort: Sort): SheetMutation {
  const params = paramsOf(m);
  const ranges = (value: unknown) =>
    Array.isArray(value) ? value.flatMap(r => (isRange(r) ? sortRange(r, sort) : [r])) : value;
  if (m.id === REMOVE_NUMFMT) return {id: m.id, params: {...params, ranges: ranges(params.ranges)}};
  if (!isObj(params.values)) return m;
  const values: Obj = {};
  for (const [id, value] of Object.entries(params.values)) {
    values[id] = isObj(value) ? {...value, ranges: ranges(value.ranges)} : value;
  }
  return {id: m.id, params: {...params, values}};
}

/** Whether two sorts move some of the same cells. */
function sortsOverlap(x: Sort, y: Sort) {
  if (x.range.startColumn > y.range.endColumn || y.range.startColumn > x.range.endColumn) {
    return false;
  }
  return [...x.from.keys()].some(r => sortMoves(r, x) && sortMoves(r, y));
}

/**
 * Sort `a` rewritten to apply after a teammate's sort `b` of some of the same cells. Where both
 * sorted, the later one wins, as if done on the cells as they were before either: `a` puts them
 * back, then sorts them its way (if it's the later one), as one sort. Elsewhere each sort stays.
 * The columns each sorts may differ, so this may become a sort per run of columns.
 */
function sortAfterSort(a: SheetMutation, aSort: Sort, bSort: Sort, aFirst: boolean) {
  const edges = [aSort.range, bSort.range].flatMap(r => [r.startColumn, r.endColumn + 1]);
  const cuts = [...new Set(edges)].toSorted((x, y) => x - y);
  const rows = [...new Set([...aSort.from.keys(), ...bSort.from.keys()])];
  const out: SheetMutation[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const start = cuts[i]!;
    const inA = inColumns(start, aSort.range);
    const inB = inColumns(start, bSort.range);
    // Where each row's cells come from, from the cells before either sort.
    const won = inA && (!aFirst || !inB) ? aSort : inB ? bSort : undefined;
    const from = new Map<number, number>();
    for (const row of rows) {
      const source = won?.from.get(row) ?? row;
      // After `b`, those cells are where `b` put them.
      const now = inB ? (bSort.to.get(source) ?? source) : source;
      if (now !== row) from.set(row, now);
    }
    if (from.size === 0) continue;
    const moved = [...from.keys()];
    const range: IRange = {
      ...aSort.range,
      startRow: Math.min(...moved),
      endRow: Math.max(...moved),
      startColumn: start,
      endColumn: cuts[i + 1]! - 1,
    };
    out.push(sortMutation(a, range, from));
  }
  return out;
}

/** A sort's rows renumbered, each by `map` (dropping rows it returns null for). */
function remapSort(sort: Sort, map: (row: number) => number | null) {
  const from = new Map<number, number>();
  for (const [row, source] of sort.from) {
    const r = map(row);
    const s = map(source);
    if (r !== null && s !== null) from.set(r, s);
  }
  return from;
}

/**
 * Where each row `sort` gives cells to takes them from, once rows `removed` are gone: the cells
 * that went into a removed row go where that row's own would have gone instead.
 */
function skipRemoved(sort: Sort, removed: Span) {
  const isRemoved = (row: number) => row >= removed.start && row <= removed.end;
  const skipped = new Map<number, number>();
  for (const [row, source] of sort.from) {
    if (isRemoved(row)) continue;
    let s = source;
    while (isRemoved(s)) s = sort.from.get(s) ?? row;
    skipped.set(row, s);
  }
  return skipped;
}

/**
 * What's lost when rows `removed` go at the same time as `sort` (`m`) of some of their cells, as
 * a write clearing it (after both, in the rows as they are once the removed ones are gone). Cells
 * sorted into a removed row go with it, and so do a removed row's own cells, wherever they were
 * sorted to: those rows are cleared. (Sorting first, then removing the rows, would keep the
 * removed rows' cells; removing first would keep the others. Neither can be had in every order.)
 */
function clearedBySort(m: SheetMutation, sort: Sort, removed: Structural & {kind: "remove"}) {
  const isRemoved = (row: number) => row >= removed.start && row <= removed.end;
  const cells: Record<string, Obj> = {};
  for (const [row, source] of sort.from) {
    if (isRemoved(row) || !isRemoved(source)) continue;
    const r = mapIndex(row, "row", removed);
    if (r === null) continue;
    const cleared: Obj = {};
    for (let c = sort.range.startColumn; c <= sort.range.endColumn; c++) cleared[c] = null;
    cells[r] = cleared;
  }
  if (Object.keys(cells).length === 0) return [];
  const params = paramsOf(m);
  return [
    {
      id: SET_RANGE_VALUES,
      params: {unitId: params.unitId, subUnitId: params.subUnitId, cellValue: cells},
    },
  ];
}

/** A cut and paste's cells (each overwritten outright), following them through a sort. */
function sortMoveRange(m: SheetMutation, sort: Sort, sheet: string | undefined): SheetMutation {
  const params = paramsOf(m);
  const part = (value: unknown) => {
    if (!isObj(value) || value.subUnitId !== sheet || !isMatrix(value.value)) return value;
    const cells: Record<string, Obj> = {};
    for (const [rowKey, row] of Object.entries(value.value)) {
      for (const [colKey, cell] of Object.entries(row)) {
        (cells[sortedRow(Number(rowKey), Number(colKey), sort)] ??= {})[colKey] = cell;
      }
    }
    return {...value, value: cells};
  };
  return {id: m.id, params: {...params, from: part(params.from), to: part(params.to)}};
}

/**
 * The sort `a` (moving `sort`) rewritten to apply after a teammate's structural change `b`: it
 * still sorts the same rows' cells, wherever those rows went. Rows that were removed drop out of
 * it, the cells that were coming from them now coming from wherever theirs were.
 */
function sortAfter(a: SheetMutation, sort: Sort, b: Structural): SheetMutation[] {
  const range = sort.range;
  let from: Map<number, number>;
  let ranges: IRange[] = [range];
  if (b.kind === "removeSheet") return [];
  if (b.kind === "insert" || b.kind === "remove") {
    if (b.axis === "col") {
      const mapped = mapRange(range, b);
      ranges = mapped ? [mapped] : [];
      from = sort.from;
    } else if (b.kind === "insert") {
      from = remapSort(sort, row => mapIndex(row, "row", b));
    } else {
      from = remapSort({...sort, from: skipRemoved(sort, b)}, row => mapIndex(row, "row", b));
    }
  } else if (b.rows?.axis === "row") {
    const move = b.rows;
    from = remapSort(sort, row => movedIndex(row, move));
  } else if (b.rows?.axis === "col") {
    const move = b.rows;
    from = sort.from;
    const cols: number[] = [];
    for (let c = range.startColumn; c <= range.endColumn; c++) cols.push(movedIndex(c, move));
    ranges = runsOf(cols).map(run => withSpan(range, "col", run));
  } else {
    // Cut and paste moves cells, not rows: the sort still sorts the same rows.
    return [a];
  }
  const moving = [...from].filter(([row, source]) => row !== source);
  if (moving.length === 0 || ranges.length === 0) return [];
  const rows = moving.map(([row]) => row);
  return ranges.map(r =>
    sortMutation(a, {...r, startRow: Math.min(...rows), endRow: Math.max(...rows)}, new Map(moving))
  );
}

/**
 * Sorts against everything else on their sheet; undefined if neither `a` nor `b` is a sort there.
 * Cells written at the same time (typed, pasted, formatted) follow the sort to wherever it moved
 * them, and the sort still sorts the same rows' cells wherever inserts, removals and moves put
 * those rows. Each is rewritten so that every order ends with the same cells, never by undoing
 * and redoing a sort (two people's rewrites of that kind could undo and redo each other forever).
 */
function transformSorts(a: SheetMutation, b: SheetMutation, aFirst: boolean) {
  const aSort = sortOf(a);
  const bSort = sortOf(b);
  if (!aSort && !bSort) return undefined;
  const sortSheet = subUnitOf(aSort ? a : b);
  const other = aSort ? b : a;
  const onSheet =
    other.id === MOVE_RANGE
      ? paramsOf(a).unitId === paramsOf(b).unitId &&
        [paramsOf(other).from, paramsOf(other).to].some(
          part => isObj(part) && part.subUnitId === sortSheet
        )
      : sameSheet(a, b);
  if (!onSheet) return undefined;
  if (aSort && bSort) {
    return sortsOverlap(aSort, bSort) ? sortAfterSort(a, aSort, bSort, aFirst) : [a];
  }
  if (aSort) {
    const bs = structural(b);
    if (!bs) return [a];
    const cleared = bs.kind === "remove" && bs.axis === "row" ? clearedBySort(a, aSort, bs) : [];
    return [...sortAfter(a, aSort, bs), ...cleared];
  }
  const sort = bSort!;
  if (a.id === SET_RANGE_VALUES) return sortCells(a, sort);
  if (a.id === SET_NUMFMT || a.id === REMOVE_NUMFMT) return [sortNumfmt(a, sort)];
  const as = structural(a);
  if (as?.kind === "remove" && as.axis === "row") return [a, ...clearedBySort(b, sort, as)];
  if (a.id === MOVE_RANGE) return [sortMoveRange(a, sort, sortSheet)];
  return [a];
}

// ---------------------------------------------------------------------------------------------
// Cut and paste, and dragging cells (move-range): `from.value` overwrites the cells it came from
// (with nothing, or for an undo with what was there before), then `to.value` overwrites where
// they go, with their contents as they were when they were moved.

const cellKey = (sheet: unknown, r: number, c: number) => `${String(sheet)}:${r}:${c}`;

/**
 * A cell write `w` (made at the same time as cut and paste `move`) as it applies after it, by
 * sheet: what it wrote into the moved cells goes with them, and what it wrote where they went is
 * overwritten by them if the write came first (`wFirst`), or stays if it came after.
 * `overwritten` is whether the move overwrites a cell.
 */
function cellsAfterMove(w: SheetMutation, move: SheetMutation, wFirst: boolean) {
  const params = paramsOf(w);
  const moveParams = paramsOf(move);
  const {from, to, fromRange, toRange} = moveParams;
  const sheet = subUnitOf(w);
  const cells = params.cellValue;
  if (params.unitId !== moveParams.unitId || !isMatrix(cells) || !isObj(from) || !isObj(to)) {
    return undefined;
  }
  /** The cells each part of the move overwrites. */
  const cellsOf = (part: Obj) => {
    const keys = new Set<string>();
    if (!isMatrix(part.value)) return keys;
    for (const [rowKey, row] of Object.entries(part.value)) {
      for (const colKey of Object.keys(row)) {
        keys.add(cellKey(part.subUnitId, Number(rowKey), Number(colKey)));
      }
    }
    return keys;
  };
  const fromCells = cellsOf(from);
  const toCells = cellsOf(to);
  const pasted = (s: unknown, r: number, c: number) => toCells.has(cellKey(s, r, c));
  const overwritten = (s: unknown, r: number, c: number) =>
    pasted(s, r, c) || fromCells.has(cellKey(s, r, c));
  // How far the cells moved (unknown if a teammate removed where they came from or went: then
  // nothing written is carried along, which is still the same in every order).
  const known = isRange(fromRange) && isRange(toRange);
  const dr = known ? toRange.startRow - fromRange.startRow : Number.NaN;
  const dc = known ? toRange.startColumn - fromRange.startColumn : Number.NaN;
  /** Written cells by sheet, then row, then column; the moved ones are put in last, and win. */
  const out = new Map<unknown, Record<string, Obj>>();
  const put = (s: unknown, r: number, c: number, cell: unknown) => {
    const bySheet = out.get(s) ?? {};
    out.set(s, bySheet);
    (bySheet[r] ??= {})[c] = cell;
  };
  const moved: [number, number, unknown][] = [];
  for (const [rowKey, row] of Object.entries(cells)) {
    for (const [colKey, cell] of Object.entries(row)) {
      const r = Number(rowKey);
      const c = Number(colKey);
      // Moved: taken from here, and pasted there.
      if (fromCells.has(cellKey(sheet, r, c)) && pasted(to.subUnitId, r + dr, c + dc)) {
        moved.push([r + dr, c + dc, cell]);
      } else if (!overwritten(sheet, r, c) || (!wFirst && pasted(sheet, r, c))) {
        put(sheet, r, c, cell);
      }
    }
  }
  for (const [r, c, cell] of moved) put(to.subUnitId, r, c, cell);
  return {out, overwritten};
}

/**
 * Cut and paste against a cell write made at the same time. The write, applied after the move,
 * writes moved cells where they went (see cellsAfterMove); the move, applied after the write,
 * pastes what it carried and then writes the same over it. Both end the same: what the move
 * overwrites, then the write's cells there as moved.
 */
function transformMoveRange(a: SheetMutation, b: SheetMutation, aFirst: boolean) {
  const pair =
    a.id === SET_RANGE_VALUES && b.id === MOVE_RANGE
      ? {write: a, move: b, wFirst: aFirst}
      : a.id === MOVE_RANGE && b.id === SET_RANGE_VALUES
        ? {write: b, move: a, wFirst: !aFirst}
        : undefined;
  if (!pair) return undefined;
  const moved = cellsAfterMove(pair.write, pair.move, pair.wFirst);
  if (!moved) return [a];
  const bs = structural(pair.move);
  const movedSheet = subUnitOf(pair.move);
  /** The write, as it applies after the move, on each sheet (keeping only cells `keep` wants). */
  const writes = (keep: (s: unknown, r: number, c: number) => boolean) =>
    [...moved.out].flatMap(([s, bySheet]) => {
      const cells: Record<string, Obj> = {};
      for (const [rowKey, row] of Object.entries(bySheet)) {
        for (const [colKey, cell] of Object.entries(row)) {
          if (keep(s, Number(rowKey), Number(colKey))) (cells[rowKey] ??= {})[colKey] = cell;
        }
      }
      const write = {
        id: pair.write.id,
        params: {...paramsOf(pair.write), subUnitId: s, cellValue: cells},
      };
      if (Object.keys(cells).length === 0) return [];
      return [
        bs && typeof s === "string" && movedSheet !== undefined
          ? shiftFormulas(write, s, movedSheet, bs)
          : write,
      ];
    });
  if (a === pair.write) return writes(() => true);
  return [a, ...writes(moved.overwritten)];
}

// ---------------------------------------------------------------------------------------------
// Things two people can set at once, where the later one must win for everyone (as with cells):
// row heights and column widths, a sheet's name, a cell's note, new sheets' places.

/**
 * Size mutations, by what they set for each row or column they name: where the indices are, and
 * whether `ranges` alone says which it sets (otherwise only those with a value in `values`).
 */
const SIZES: Record<string, {axis: Axis; values: string; wholeRanges: boolean}> = {
  "sheet.mutation.set-worksheet-row-height": {axis: "row", values: "rowHeight", wholeRanges: false},
  "sheet.mutation.set-worksheet-col-width": {axis: "col", values: "colWidth", wholeRanges: false},
  // Univer clears the flag for rows in `ranges` without a value.
  "sheet.mutation.set-worksheet-row-is-auto-height": {
    axis: "row",
    values: "autoHeightInfo",
    wholeRanges: true,
  },
};
const ROW_AUTO_HEIGHT = "sheet.mutation.set-worksheet-row-auto-height";

/** The rows (or columns) a size mutation sets. */
function sizedIndices(m: SheetMutation): Set<number> {
  const params = paramsOf(m);
  const out = new Set<number>();
  if (m.id === ROW_AUTO_HEIGHT) {
    const items = params.rowsAutoHeightInfo;
    for (const item of Array.isArray(items) ? items : []) {
      if (isObj(item) && typeof item.row === "number") out.add(item.row);
    }
    return out;
  }
  const size = SIZES[m.id];
  if (!size || !Array.isArray(params.ranges)) return out;
  const values = params[size.values];
  for (const range of params.ranges) {
    if (!isRange(range)) continue;
    const span = spanOf(range, size.axis);
    for (let i = span.start; i <= span.end; i++) {
      if (size.wholeRanges || typeof values === "number" || (isObj(values) && values[i] != null)) {
        out.add(i);
      }
    }
  }
  return out;
}

/** Size mutation `a` without the rows (or columns) a later one sets anyway. */
function sizesAfter(a: SheetMutation, b: SheetMutation): SheetMutation[] {
  const taken = sizedIndices(b);
  const params = paramsOf(a);
  if (a.id === ROW_AUTO_HEIGHT) {
    const items = Array.isArray(params.rowsAutoHeightInfo) ? params.rowsAutoHeightInfo : [];
    const left = items.filter(
      item => !(isObj(item) && typeof item.row === "number" && taken.has(item.row))
    );
    return left.length === 0 ? [] : [{id: a.id, params: {...params, rowsAutoHeightInfo: left}}];
  }
  const size = SIZES[a.id]!;
  const mine = sizedIndices(a);
  const left = [...mine].filter(i => !taken.has(i));
  if (left.length === mine.size) return [a];
  if (left.length === 0) return [];
  const template =
    Array.isArray(params.ranges) && isRange(params.ranges[0]) ? params.ranges[0] : {};
  const ranges = runsOf(left).map(run => withSpan(template, size.axis, run));
  return [{id: a.id, params: {...params, ranges}}];
}

const SET_SHEET_NAME = "sheet.mutation.set-worksheet-name";
const INSERT_SHEET = "sheet.mutation.insert-sheet";
const UPDATE_NOTE = "sheet.mutation.update-note";
const REMOVE_NOTE = "sheet.mutation.remove-note";

/** A note mutation's cell, if it names one. */
function noteCell(m: SheetMutation) {
  const {row, col} = paramsOf(m);
  if ((m.id !== UPDATE_NOTE && m.id !== REMOVE_NOTE) || typeof row !== "number") return undefined;
  return typeof col === "number" ? `${row}:${col}` : undefined;
}

/** A new sheet's id, name and place. */
function newSheet(m: SheetMutation) {
  const {sheet, index} = paramsOf(m);
  if (m.id !== INSERT_SHEET || !isObj(sheet) || typeof index !== "number") return undefined;
  return {id: sheet.id, name: sheet.name, index};
}

/**
 * Two new sheets with the same name: the later one is renamed, for everyone (the person who added
 * it already sees it under its first name, so that's renamed too: see transformTies).
 */
const renamedSheet = (name: string) => `${name} (2)`;

/** Settings two people can change at once: the later change wins. */
function transformTies(a: SheetMutation, b: SheetMutation, aFirst: boolean) {
  const params = paramsOf(a);
  const bParams = paramsOf(b);
  if (a.id !== b.id || params.unitId !== bParams.unitId) return undefined;
  if (SIZES[a.id] || a.id === ROW_AUTO_HEIGHT) {
    if (!sameSheet(a, b)) return undefined;
    return aFirst ? sizesAfter(a, b) : [a];
  }
  if (a.id === SET_SHEET_NAME) {
    return aFirst && sameSheet(a, b) ? [] : [a];
  }
  if (a.id === INSERT_SHEET) {
    const mine = newSheet(a);
    const theirs = newSheet(b);
    if (!mine || !theirs || mine.id === theirs.id) return undefined;
    // Added at the same place: whichever the room ordered first ends up first.
    const index = theirs.index < mine.index || (theirs.index === mine.index && !aFirst);
    const out: SheetMutation = index ? {id: a.id, params: {...params, index: mine.index + 1}} : a;
    if (mine.name !== theirs.name || typeof mine.name !== "string") return [out];
    if (!aFirst) {
      const sheet = {...(isObj(params.sheet) ? params.sheet : {}), name: renamedSheet(mine.name)};
      return [{id: out.id, params: {...paramsOf(out), sheet}}];
    }
    // Ours came first: theirs, already added here under the same name, is renamed.
    const rename: SheetMutation = {
      id: SET_SHEET_NAME,
      params: {unitId: params.unitId, subUnitId: theirs.id, name: renamedSheet(mine.name)},
    };
    return [out, rename];
  }
  return undefined;
}

/** Two notes on the same cell at once: the later one wins (as does removing it). */
function transformNotes(a: SheetMutation, b: SheetMutation, aFirst: boolean) {
  const cell = noteCell(a);
  if (cell === undefined || noteCell(b) !== cell) return undefined;
  if (paramsOf(a).unitId !== paramsOf(b).unitId || subUnitOf(a) !== subUnitOf(b)) return undefined;
  return aFirst ? [] : [a];
}

/**
 * Two cuts and pastes at the same time: each overwrites its cells outright, so where both write
 * the same cell the later one wins, and the earlier one leaves those cells alone.
 */
function transformMoveRanges(a: SheetMutation, b: SheetMutation, aFirst: boolean) {
  if (!aFirst) return [a];
  const params = paramsOf(a);
  const bParams = paramsOf(b);
  if (params.unitId !== bParams.unitId) return [a];
  const written = new Set<string>();
  for (const part of [bParams.from, bParams.to]) {
    if (!isObj(part) || !isMatrix(part.value)) continue;
    for (const [rowKey, row] of Object.entries(part.value)) {
      for (const colKey of Object.keys(row)) written.add(cellKey(part.subUnitId, +rowKey, +colKey));
    }
  }
  const without = (part: unknown) => {
    if (!isObj(part) || !isMatrix(part.value)) return part;
    const value: Record<string, Obj> = {};
    for (const [rowKey, row] of Object.entries(part.value)) {
      for (const [colKey, cell] of Object.entries(row)) {
        if (!written.has(cellKey(part.subUnitId, +rowKey, +colKey))) {
          (value[rowKey] ??= {})[colKey] = cell;
        }
      }
    }
    return {...part, value};
  };
  return [{id: a.id, params: {...params, from: without(params.from), to: without(params.to)}}];
}

/** `a` (a single mutation) rewritten to apply after `b`. May become zero or two mutations. */
function transformOne(a: SheetMutation, b: SheetMutation, aFirst: boolean): SheetMutation[] {
  if (a.id === SET_RANGE_VALUES && b.id === SET_RANGE_VALUES) return transformCells(a, b, aFirst);
  const tied = transformTies(a, b, aFirst) ?? transformNotes(a, b, aFirst);
  if (tied) return tied;
  const sorted = transformSorts(a, b, aFirst);
  if (sorted) return sorted;
  const pasted = transformMoveRange(a, b, aFirst);
  if (pasted) return pasted;
  if (a.id === MOVE_RANGE && b.id === MOVE_RANGE) return transformMoveRanges(a, b, aFirst);
  const bs = structural(b);
  if (!bs) return [a];
  // Cut and paste moves cells, not rows or columns: their sizes stay.
  if (b.id === MOVE_RANGE && (SIZES[a.id] || a.id === ROW_AUTO_HEIGHT)) return [a];
  const sheet = subUnitOf(a);
  const movedSheet = subUnitOf(b);
  if (sheet !== undefined && movedSheet !== undefined && sheet !== movedSheet) {
    // Another sheet: only references in its formulas to the changed sheet move.
    return [shiftFormulas(a, sheet, movedSheet, bs)];
  }
  if (bs.kind === "removeSheet") return sheet === undefined ? [a] : [];

  const as = structural(a);
  const range = rangeParam(a);
  if (as?.kind === "move" && as.rows && (bs.kind === "insert" || bs.kind === "remove")) {
    if (as.rows.axis === bs.axis) return transformMove(a, as.rows, bs);
  }
  if (as?.kind === "move" && as.rows && bs.kind === "move" && bs.rows) {
    // Moving columns doesn't change which rows are where (nor rows columns).
    if (as.rows.axis !== bs.rows.axis) return [a];
    return transformMoves(a, as.rows, b, bs.rows, aFirst);
  }
  if (as && range && bs.kind === "move" && (as.kind === "insert" || as.kind === "remove")) {
    // Inserting or removing whole rows isn't changed by moving columns (or cells).
    if (!bs.rows || bs.rows.axis !== as.axis || movesNothing(bs.rows)) return [a];
    const move = bs.rows;
    const set = (start: number, end: number): IRange =>
      move.axis === "row"
        ? {...range, startRow: start, endRow: end}
        : {...range, startColumn: start, endColumn: end};
    if (as.kind === "insert") {
      const at = insertedAt(as.at, move);
      return [withRange(a, set(at, at + as.count - 1))];
    }
    // The rows being removed may no longer be next to each other.
    return movedRuns(as.start, as.end, move).map(run => withRange(a, set(run.start, run.end)));
  }
  if (as && range && bs.kind !== "move" && (as.kind === "insert" || as.kind === "remove")) {
    if (as.axis !== bs.axis) {
      // Inserting rows doesn't move columns, but a column insert's range spans rows, so map it.
      const mapped = mapRange(range, bs);
      return mapped ? [withRange(a, mapped)] : [];
    }
    const axis = as.axis;
    const set = (start: number, end: number): IRange =>
      axis === "row"
        ? {...range, startRow: start, endRow: end}
        : {...range, startColumn: start, endColumn: end};
    if (as.kind === "insert") {
      let at = as.at;
      if (bs.kind === "insert") {
        // Same spot: whichever the room ordered first ends up on top.
        if (bs.at < at || (bs.at === at && !aFirst)) at += bs.count;
      } else if (at > bs.end) {
        at -= bs.end - bs.start + 1;
      } else if (at > bs.start) {
        // Inserting inside rows a teammate deleted: insert where they were.
        at = bs.start;
      }
      return [withRange(a, set(at, at + as.count - 1))];
    }
    // `a` removes [start, end].
    if (bs.kind === "insert") {
      if (bs.at <= as.start) {
        return [withRange(a, set(as.start + bs.count, as.end + bs.count))];
      }
      if (bs.at > as.end) return [a];
      // A teammate inserted inside the block being removed: keep their new rows, removing the
      // part after them first so the part before keeps its position.
      return [
        withRange(a, set(bs.at + bs.count, as.end + bs.count)),
        withRange(a, set(as.start, bs.at - 1)),
      ];
    }
    const mapped = mapSpan({start: as.start, end: as.end}, bs);
    return mapped ? [withRange(a, set(mapped.start, mapped.end))] : [];
  }

  const mapped = mapParams(a.params, bs);
  const params = isObj(mapped) ? mapCellPositions(a.id, mapped, bs) : mapped;
  if (params === null) return [];
  // A row move that lost its rows or its target (to a teammate's move) has nothing left to do;
  // sent without them, it would throw.
  if (as?.kind === "move" && as.rows) {
    if (!isObj(params) || !isRange(params.sourceRange) || !isRange(params.targetRange)) return [];
  }
  const result = {id: a.id, params};
  return [
    sheet !== undefined && movedSheet !== undefined
      ? shiftFormulas(result, sheet, movedSheet, bs)
      : result,
  ];
}

/**
 * Transforms two concurrent lists of mutations against each other: returns `[a', b']` such that
 * applying `b` then `a'` gives the same sheet as applying `a` then `b'`.
 */
export function transform(
  a: SheetMutation[],
  b: SheetMutation[],
  aFirst: boolean
): [SheetMutation[], SheetMutation[]] {
  if (a.length === 0 || b.length === 0) return [a, b];
  if (a.length > 1) {
    const [head, b1] = transform([a[0]!], b, aFirst);
    const [rest, b2] = transform(a.slice(1), b1, aFirst);
    return [[...head, ...rest], b2];
  }
  if (b.length > 1) {
    const [a1, head] = transform(a, [b[0]!], aFirst);
    const [a2, rest] = transform(a1, b.slice(1), aFirst);
    return [a2, [...head, ...rest]];
  }
  return [transformOne(a[0]!, b[0]!, aFirst), transformOne(b[0]!, a[0]!, !aFirst)];
}

/** Whether a mutation moves rows, columns or ranges (and so can shift other things). */
export const isStructural = (m: SheetMutation) => structural(m) !== undefined;

/** Ranges on sheet `sheetId` (e.g. a teammate's selection) moved through mutations just applied. */
export function mapRanges(
  ranges: SheetRange[],
  sheetId: string,
  applied: SheetMutation[]
): SheetRange[] {
  let current = ranges.map(toIRange);
  for (const m of applied) {
    const s = structural(m);
    if (!s || subUnitOf(m) !== sheetId) continue;
    current = current.flatMap(range => mapRange(range, s) ?? []);
  }
  return current;
}

/** A range as sent over the wire (rangeType as a plain number). */
function toIRange(range: SheetRange): IRange {
  const {rangeType, ...rest} = range;
  if (rangeType === undefined) return rest;
  const type = [RANGE_TYPE.NORMAL, RANGE_TYPE.ROW, RANGE_TYPE.COLUMN, RANGE_TYPE.ALL].find(
    t => t.valueOf() === rangeType
  );
  return type === undefined ? rest : {...rest, rangeType: type};
}
