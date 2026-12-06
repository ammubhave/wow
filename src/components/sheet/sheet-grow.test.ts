import {RANGE_TYPE} from "@univerjs/presets";
import {describe, expect, it} from "vite-plus/test";

import {GROW_BY, GROW_MAX, growthFor, growthMutations} from "./sheet-grow";

const cell = (row: number, col: number) => ({
  startRow: row,
  endRow: row,
  startColumn: col,
  endColumn: col,
});
const size = {rows: 200, cols: 26};

describe("growthFor", () => {
  it("adds nothing away from the edges", () => {
    expect(growthFor([cell(0, 0)], size)).toEqual({cols: 0, rows: 0});
    expect(growthFor([cell(150, 20)], size)).toEqual({cols: 0, rows: 0});
  });

  it("adds columns near the last one, and rows near the last one", () => {
    expect(growthFor([cell(0, 23)], size)).toEqual({cols: GROW_BY.col, rows: 0});
    expect(growthFor([cell(0, 25)], size)).toEqual({cols: GROW_BY.col, rows: 0});
    expect(growthFor([cell(189, 0)], size)).toEqual({cols: 0, rows: GROW_BY.row});
    expect(growthFor([cell(199, 25)], size)).toEqual({cols: GROW_BY.col, rows: GROW_BY.row});
  });

  it("goes by the far end of a selected range", () => {
    expect(growthFor([{startRow: 0, endRow: 0, startColumn: 0, endColumn: 25}], size)).toEqual({
      cols: GROW_BY.col,
      rows: 0,
    });
  });

  it("doesn't take whole rows for the last column, or whole columns for the last row", () => {
    const wholeColumn = {
      startRow: 0,
      endRow: 199,
      startColumn: 2,
      endColumn: 2,
      rangeType: RANGE_TYPE.COLUMN,
    };
    const wholeRow = {
      startRow: 3,
      endRow: 3,
      startColumn: 0,
      endColumn: 25,
      rangeType: RANGE_TYPE.ROW,
    };
    const all = {
      startRow: 0,
      endRow: 199,
      startColumn: 0,
      endColumn: 25,
      rangeType: RANGE_TYPE.ALL,
    };
    expect(growthFor([wholeColumn], size)).toEqual({cols: 0, rows: 0});
    expect(growthFor([wholeRow], size)).toEqual({cols: 0, rows: 0});
    expect(growthFor([all], size)).toEqual({cols: 0, rows: 0});
    // The last column itself, whole, does reach for more columns.
    expect(growthFor([{...wholeColumn, startColumn: 25, endColumn: 25}], size)).toEqual({
      cols: GROW_BY.col,
      rows: 0,
    });
  });

  it("stops at the maximum", () => {
    const big = {rows: GROW_MAX.row, cols: GROW_MAX.col};
    expect(growthFor([cell(big.rows - 1, big.cols - 1)], big)).toEqual({cols: 0, rows: 0});
    const nearly = {rows: GROW_MAX.row - 5, cols: GROW_MAX.col - 3};
    expect(growthFor([cell(nearly.rows - 1, nearly.cols - 1)], nearly)).toEqual({cols: 3, rows: 5});
  });

  it("adds nothing for no selection", () => {
    expect(growthFor([], size)).toEqual({cols: 0, rows: 0});
  });
});

describe("growthMutations", () => {
  const ids = {unitId: "u", subUnitId: "s"};

  it("inserts past the end, columns first", () => {
    const [cols, rows] = growthMutations({cols: 26, rows: 1000}, size, ids);
    expect(cols).toEqual({
      id: "sheet.mutation.insert-col",
      params: {
        ...ids,
        range: {
          startRow: 0,
          endRow: 199,
          startColumn: 26,
          endColumn: 51,
          rangeType: RANGE_TYPE.COLUMN,
        },
      },
    });
    expect(rows).toEqual({
      id: "sheet.mutation.insert-row",
      params: {
        ...ids,
        range: {
          startRow: 200,
          endRow: 1199,
          startColumn: 0,
          endColumn: 51,
          rangeType: RANGE_TYPE.ROW,
        },
      },
    });
  });

  it("makes nothing for no growth", () => {
    expect(growthMutations({cols: 0, rows: 0}, size, ids)).toEqual([]);
  });
});
