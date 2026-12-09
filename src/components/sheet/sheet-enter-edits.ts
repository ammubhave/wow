import type {FUniver} from "@univerjs/presets";

/**
 * Enter edits the selected cell, as in Google Sheets, rather than moving down a cell (Univer's
 * default, Excel's way). While a cell is being edited, Enter still saves it and moves down, and
 * Shift+Enter, Tab and F2 are unchanged.
 *
 * Univer reads keys on the window, in the capture phase: this must be added before Univer starts,
 * to hear them first (hence `getAPI`, for the Univer made after it). It only takes Enter when the
 * sheet itself has the keyboard (not a dialog's field, a menu or a button inside it) and no cell
 * is being edited.
 */
export function enableEnterToEdit(
  getAPI: () => FUniver | undefined,
  container: HTMLElement
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing) return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || !container.contains(target)) return;
    if (target.closest("input, textarea, select, button, [role=menu], [role=dialog]")) return;
    const workbook = getAPI()?.getActiveWorkbook();
    if (!workbook || workbook.isCellEditing()) return;
    if (!workbook.startEditing()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("keydown", onKeyDown, {capture: true});
  return () => window.removeEventListener("keydown", onKeyDown, {capture: true});
}
