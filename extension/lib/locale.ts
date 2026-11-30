import {
  baseLocale,
  type Locale,
  overwriteGetLocale,
  overwriteSetLocale,
  toLocale,
} from "@/paraglide/runtime";

/**
 * The extension's language: the browser's, as the first of its languages that the app has (as
 * on the website before you pick one), read again on each call so it follows the browser's.
 *
 * Paraglide's own resolution doesn't fit the extension: in the background (a service worker, no
 * `window`) it takes itself for a server and always says English, and in a hunt's page it would
 * keep its language cookie in that site's cookies. So it's replaced here, and choosing a language
 * stores nothing (the extension has no picker; wxt.config.ts also leaves Paraglide's cookie code
 * out of the build). Every entrypoint imports this module before it shows any text.
 */
export function browserLocale(): Locale {
  const tags = [...(globalThis.navigator?.languages ?? [])];
  try {
    tags.push(browser.i18n.getUILanguage());
  } catch {
    // Not offered here: the browser's languages are enough.
  }
  for (const tag of tags) {
    const locale = toLocale(tag) ?? toLocale(tag.split("-")[0]);
    if (locale) return locale;
  }
  return baseLocale;
}

overwriteGetLocale(browserLocale);
overwriteSetLocale(() => undefined);
