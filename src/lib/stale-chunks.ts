import type {RouterHistory} from "@tanstack/react-router";

/*
 * A tab left open across a deploy still runs the old build, whose code-split chunks (hashed file
 * names under /assets/) the new deploy no longer has: the first page (or lazy component) it needs
 * that it hasn't loaded yet fails to load. Loading the page again gets the current build. Every
 * push to main deploys, so this is common.
 */

/**
 * Whether `error` is the browser failing to load one of the app's chunks or its CSS. A missing
 * chunk is a 404 that isn't JavaScript (plain text, see src/index.ts; it used to be the app's HTML
 * page), which a browser can report as the wrong MIME type rather than a failed fetch: the
 * messages below cover both.
 */
export function isChunkLoadError(error: unknown) {
  if (typeof error !== "object" || error === null || !("message" in error)) return false;
  const {message} = error;
  if (typeof message !== "string") return false;
  return [
    "Failed to fetch dynamically imported module", // Chrome
    "error loading dynamically imported module", // Firefox
    "Importing a module script failed", // Safari
    "is not a valid JavaScript MIME type", // Safari, when the server sent HTML
    "Unable to preload CSS", // Vite, a chunk's stylesheet
  ].some(text => message.includes(text));
}

/**
 * A failure this soon after reloading for one isn't old code (the reload fetched the current
 * build): something else is wrong, so show the error page rather than reload in a loop.
 */
export const RELOAD_COOLDOWN_MS = 30_000;

/** Whether a reload for a stale chunk may happen now, given when the last one did (if any). */
export function mayReloadAgain(lastReloadAt: number | null, now: number) {
  return lastReloadAt === null || !(Math.abs(now - lastReloadAt) < RELOAD_COOLDOWN_MS);
}

const RELOADED_AT_KEY = "wow:stale-chunk-reload";

/**
 * Whether reloading would help: not offline (a reload would only swap the app's error page for
 * the browser's), and not just reloaded for this. Never without sessionStorage, which is what
 * stops a reload loop.
 */
export function canReloadForStaleChunk() {
  if (typeof window === "undefined" || !navigator.onLine) return false;
  try {
    const stored = sessionStorage.getItem(RELOADED_AT_KEY);
    return mayReloadAgain(stored === null ? null : Number(stored), Date.now());
  } catch {
    return false;
  }
}

/** A full page load of `href` (by default, this page again), which fetches the current build. */
export function reloadForStaleChunk(href?: string) {
  try {
    sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now()));
  } catch {
    // canReloadForStaleChunk() said no without it.
  }
  if (href === undefined) window.location.reload();
  else window.location.assign(href);
}

/**
 * Once any chunk has failed to load (Vite's `vite:preloadError`: a link's hover preload, a lazy
 * component, the call code fetched in the background), the next link to another page is a full
 * page load of where it goes, rather than a client-side navigation into code that's gone. Not
 * a reload there and then: that could be mid-sentence in chat. A navigation whose own code fails
 * is handled where it's caught (ErrorPage, and the router's lazy route components).
 */
export function recoverFromStaleChunks(router: {history: RouterHistory}) {
  let stale = false;
  window.addEventListener("vite:preloadError", () => {
    stale = true;
  });
  router.history.block({
    blockerFn: ({currentLocation, nextLocation, action}) => {
      // PUSH only: replaces (search params, redirects) and Back/Forward stay in the app.
      if (!stale || action !== "PUSH" || nextLocation.pathname === currentLocation.pathname) {
        return false;
      }
      if (!canReloadForStaleChunk()) return false;
      reloadForStaleChunk(nextLocation.href);
      return true;
    },
    enableBeforeUnload: false,
  });
}
