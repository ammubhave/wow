import {useSyncExternalStore} from "react";

/**
 * Focus mode: a puzzle's sheet or whiteboard with nothing else around it. The puzzle page turns it
 * on and off (it hides its own side panel); the workspace layout hides its header and footer.
 * Only while that puzzle page is open: leaving it turns focus mode off.
 */
let focused = false;
const listeners = new Set<() => void>();

export function setFocusMode(next: boolean) {
  if (next === focused) return;
  focused = next;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useFocusMode() {
  return useSyncExternalStore(
    subscribe,
    () => focused,
    () => false
  );
}

/** Ctrl+Shift+F (⌘⇧F on a Mac), as in Google Sheets, where it hides the menus. */
export function isFocusShortcut(event: KeyboardEvent) {
  return (
    event.shiftKey &&
    !event.altKey &&
    (event.metaKey || event.ctrlKey) &&
    !(event.metaKey && event.ctrlKey) &&
    event.code === "KeyF"
  );
}
