/**
 * The built-in sheet grows as people reach its edge, as Google Sheets lets you add rows and
 * columns at the bottom: a new sheet has 26 columns and 200 rows, and puzzles often need more.
 * Selecting a cell near the last column (or row) adds more past it.
 *
 * It adds them with the same insert-col / insert-row mutations as Insert in the menu, so teammates
 * get them like any edit and concurrent edits are transformed through them (see sheet-ot.ts).
 */

import {RANGE_TYPE, type IRange} from "@univerjs/presets";

/** How close to the edge (cells from the last one) a selection has to come. */
export const GROW_NEAR = {col: 2, row: 10};
/** How many to add at a time. */
export const GROW_BY = {col: 26, row: 1000};
/** No further than this by growing; Insert still can. */
export const GROW_MAX = {col: 702, row: 100_000};

export type Growth = {cols: number; rows: number};

/** How many to add along one axis, when the selection's far end is at `last` of `count`. */
const grow = (last: number, count: number, axis: "col" | "row") =>
  last >= 0 && last >= count - 1 - GROW_NEAR[axis] && count < GROW_MAX[axis]
    ? Math.min(GROW_BY[axis], GROW_MAX[axis] - count)
    : 0;

/**
 * How many columns and rows to add for this selection, given the sheet's size. Whole rows don't
 * reach for more columns (they already span them all), nor whole columns for more rows.
 */
export function growthFor(
  selections: readonly IRange[],
  size: {rows: number; cols: number}
): Growth {
  let lastCol = -1;
  let lastRow = -1;
  for (const range of selections) {
    const type = range.rangeType ?? RANGE_TYPE.NORMAL;
    if (type === RANGE_TYPE.ALL) continue;
    if (type !== RANGE_TYPE.ROW) lastCol = Math.max(lastCol, range.endColumn);
    if (type !== RANGE_TYPE.COLUMN) lastRow = Math.max(lastRow, range.endRow);
  }
  return {cols: grow(lastCol, size.cols, "col"), rows: grow(lastRow, size.rows, "row")};
}

/** The insert mutations that add `growth` past the end of a sheet of this size. */
export function growthMutations(
  growth: Growth,
  size: {rows: number; cols: number},
  ids: {unitId: string; subUnitId: string}
) {
  const mutations: {id: string; params: object}[] = [];
  if (growth.cols > 0) {
    mutations.push({
      id: "sheet.mutation.insert-col",
      params: {
        ...ids,
        range: {
          startRow: 0,
          endRow: size.rows - 1,
          startColumn: size.cols,
          endColumn: size.cols + growth.cols - 1,
          rangeType: RANGE_TYPE.COLUMN,
        },
      },
    });
  }
  if (growth.rows > 0) {
    mutations.push({
      id: "sheet.mutation.insert-row",
      params: {
        ...ids,
        range: {
          startRow: size.rows,
          endRow: size.rows + growth.rows - 1,
          startColumn: 0,
          // Columns added just above are there by the time this runs.
          endColumn: size.cols + growth.cols - 1,
          rangeType: RANGE_TYPE.ROW,
        },
      },
    });
  }
  return mutations;
}
