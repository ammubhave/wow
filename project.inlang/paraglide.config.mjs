import {defineConfig} from "@inlang/paraglide-js";

/**
 * Paraglide's settings, read by both the Vite plugin and `pnpm i18n` (the CLI). Messages live in
 * messages/{locale}.json and messages/<area>/{locale}.json (see settings.json); they compile to
 * typed functions in src/paraglide (generated, not committed).
 *
 * The locale: the wow_locale cookie (a language picker sets it), else the browser's languages,
 * else English. The Worker has no cookie access without middleware, so server-side text (errors,
 * notifications, emails) is in the base locale for now.
 */
export default defineConfig({
  outdir: "./src/paraglide",
  strategy: ["cookie", "preferredLanguage", "baseLocale"],
  cookieName: "wow_locale",
  emitTsDeclarations: true,
});
