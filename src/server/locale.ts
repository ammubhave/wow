import {AsyncLocalStorage} from "node:async_hooks";

import {
  baseLocale,
  extractLocaleFromRequest,
  isLocale,
  type Locale,
  overwriteServerAsyncLocalStorage,
} from "@/paraglide/runtime";

/**
 * The language Paraglide's `getLocale()` (and so every `m.key()`) uses on the server: the
 * requester's for a request (its wow_locale cookie, else Accept-Language), so errors and the like
 * come back in their language; a given reader's for text made for someone else (push).
 * Outside both, the base locale.
 */
const storage = new AsyncLocalStorage<{locale?: Locale; origin?: string}>();
overwriteServerAsyncLocalStorage(storage);

/** Runs `fn` (handling `request`) in the requester's language. */
export const withRequestLocale = <T>(request: Request, fn: () => T) =>
  storage.run({locale: extractLocaleFromRequest(request), origin: new URL(request.url).origin}, fn);

/** Runs `fn` in `locale` (one of the app's, else the base locale): text for a given reader. */
export const withLocale = <T>(locale: string | null | undefined, fn: () => T) =>
  storage.run({locale: toAppLocale(locale)}, fn);

export const toAppLocale = (locale: string | null | undefined): Locale =>
  locale && isLocale(locale) ? locale : baseLocale;
