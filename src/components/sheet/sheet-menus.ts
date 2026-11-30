import type {FUniver} from "@univerjs/presets";
import {toast} from "sonner";

import {track} from "@/lib/analytics";
import {searchImage} from "@/lib/image-search";

import {makeCrosswordGrid, removeCrosswordGrids} from "./sheet-crossword";
import {peerColor} from "./sheet-presence";

/** Biggest crossword grid, per side (big enough for any published crossword). */
const MAX_GRID_SIDE = 50;

/** The "others" group of the cells' right-click menu (a path: position, then group). */
const CELL_MENU = ["contextMenu.mainArea", "contextMenu.others"];

/** Univer's right-click menu on a sheet image (a drawing), and its "others" group. */
const IMAGE_MENU = ["contextMenu.drawing", "contextMenu.others"];

/** A person's highlight: a see-through tint of their colour, readable in light and dark sheets. */
export const highlightColor = (userId: string) => `${peerColor(userId)}4d`;

function selection(api: FUniver) {
  const sheet = api.getActiveWorkbook()?.getActiveSheet();
  const ranges = sheet?.getSelection()?.getActiveRangeList() ?? [];
  return sheet ? {sheet, ranges} : null;
}

/** Puts a formula in the selected cell (the top-left one of a range); false when none is. */
export function insertFormula(api: FUniver, formula: string) {
  const current = selection(api);
  const range = current?.ranges[0];
  if (!current || !range) return false;
  current.sheet.getRange(range.getRow(), range.getColumn()).setValue(formula);
  return true;
}

/**
 * WOW's own sheet actions: the puzzle tools (formulas, with examples; also in the bar above the
 * sheet) and crossword grids, in the right-click menu, and highlighting cells in your colour (the
 * one teammates see your cursor in), in the toolbar and the right-click menu.
 */
export function registerSheetMenus(
  api: FUniver,
  currentUserId: () => string | undefined,
  openTools: () => void
) {
  // Right-clicking an image in the sheet: search the web for it (reverse image search).
  api
    .createMenu({
      id: "wow.search-image",
      title: "Search the web for this image",
      icon: "SearchIcon",
      action: () => {
        const image = api.getActiveWorkbook()?.getActiveSheet()?.getActiveImages()[0];
        const source = image?.toBuilder().getSource();
        if (!source) {
          toast.error("Select an image in the sheet first.");
          return;
        }
        searchImage(source);
        track("sheet_image_searched");
      },
    })
    .appendTo(IMAGE_MENU);

  api
    .createMenu({
      id: "wow.puzzle-tools",
      title: "Puzzle tools…",
      icon: "FunctionIcon",
      action: () => {
        openTools();
        track("sheet_tools_opened");
      },
    })
    .appendTo(CELL_MENU);

  const highlight = (id: string) =>
    api.createMenu({
      id,
      title: "Highlight in my color",
      tooltip: "Highlight in my color. Teammates see which cells you are working on.",
      icon: "PaintBucketDoubleIcon",
      action: () => {
        const userId = currentUserId();
        const current = selection(api);
        if (!userId || !current) return;
        for (const range of current.ranges) range.setBackgroundColor(highlightColor(userId));
        track("sheet_highlighted");
      },
    });
  highlight("wow.highlight-mine").appendTo("ribbon.start.others");
  highlight("wow.highlight-mine.context").appendTo(CELL_MENU);

  // In the right-click menu: select the grid's cells, then make it.
  api
    .createMenu({
      id: "wow.crossword.make",
      title: "Make crossword grid",
      icon: "GridIcon",
      action: () => {
        const current = selection(api);
        const range = current?.ranges[0]?.getRange();
        if (!current || !range) return;
        const rows = range.endRow - range.startRow + 1;
        const cols = range.endColumn - range.startColumn + 1;
        if (rows < 2 || cols < 2) {
          toast.info("Select the cells for the grid first, for example 15 × 15.", {
            id: "crossword",
          });
          return;
        }
        if (rows > MAX_GRID_SIDE || cols > MAX_GRID_SIDE) {
          toast.info(`The maximum grid size is ${MAX_GRID_SIDE} × ${MAX_GRID_SIDE}.`, {
            id: "crossword",
          });
          return;
        }
        makeCrosswordGrid(api, current.sheet, range);
        track("sheet_crossword_created", {rows, cols});
        toast.success("The crossword grid is ready. Type # or . for a black square.", {
          id: "crossword",
        });
      },
    })
    .appendTo(CELL_MENU);
  api
    .createMenu({
      id: "wow.crossword.remove",
      title: "Remove crossword numbering",
      action: () => {
        const current = selection(api);
        const range = current?.ranges[0]?.getRange();
        if (!current || !range) return;
        const removed = removeCrosswordGrids(api, current.sheet, range);
        toast.info(removed ? "Clue numbers removed." : "Select a cell in a crossword grid first.", {
          id: "crossword",
        });
      },
    })
    .appendTo(CELL_MENU);
}
