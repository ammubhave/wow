import {useLocalStorage} from "usehooks-ts";

/*
 * Do not disturb: a switch in the account menu, kept in this browser (not the account), that
 * pauses notification pop-ups, desktop notifications, call chimes and the bell's wiggle. The bell
 * still collects everything, and the unread count still shows.
 */

const STORAGE_KEY = "wow:do-not-disturb";

/** Whether Do not disturb is on in this browser, and the switch for it (kept in step across tabs). */
export function useDoNotDisturb() {
  return useLocalStorage(STORAGE_KEY, false);
}

/** For code outside React (a message arriving): whether Do not disturb is on right now. */
export function isDoNotDisturb() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "false") === true;
  } catch {
    return false;
  }
}
