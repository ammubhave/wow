import {readFileSync} from "node:fs";
import {resolve} from "node:path";

import tailwindcss from "@tailwindcss/vite";
import {defineConfig} from "wxt";

import {EXTENSION_ID} from "../src/lib/extension";

/**
 * The WOW Chrome extension (WXT + React). It shares the website's code (`@/` is ../src): the
 * oRPC client, the puzzle panel, chat, voice and presence, signed in with an OAuth access token
 * (src/lib/extension.ts) instead of the session cookie.
 *
 * `pnpm ext:dev` builds against a local WOW (WOW_ORIGIN, default http://localhost:3140) and opens
 * Chrome with it; `pnpm ext:build` / `pnpm ext:zip` build for https://www.wafflehaus.io.
 */
const originFor = (mode: string) =>
  process.env.WOW_ORIGIN ??
  (mode === "development" ? "http://localhost:3140" : "https://www.wafflehaus.io");

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  // `@/` is the website's src, as in its own code. WXT always points `@` at this folder after
  // reading `alias`, so it's changed once the config is resolved (Vite and the tsconfig both).
  hooks: {
    "config:resolved": wxt => {
      wxt.config.alias["@"] = resolve(import.meta.dirname, "../src");
    },
    "build:publicAssets": (_wxt, files) => {
      files.push(...chromeLocales());
    },
  },
  // The Chrome Web Store's public key for the extension (extension/.pubkey) gives development
  // builds the store's ID, which its OAuth redirect URI and the server's trusted origins name.
  manifest: ({mode}) => ({
    // Chrome's own translation: the text is in messages/core/<locale>.json (see chromeLocales).
    name: "__MSG_name__",
    version: "0.1.0",
    description: "__MSG_description__",
    default_locale: "en",
    // Not in the Chrome Web Store's package (`pnpm ext:zip`), which the store refuses with a key:
    // the store's copy gets its ID from the store.
    ...(process.env.WOW_STORE_PACKAGE
      ? {}
      : {key: readFileSync(resolve(import.meta.dirname, ".pubkey"), "utf8").trim()}),
    permissions: [
      "identity",
      "storage",
      "contextMenus",
      "activeTab",
      "declarativeNetRequestWithHostAccess",
      // Desktop notifications when someone @mentions you, and an alarm that keeps them coming.
      "notifications",
      "alarms",
    ],
    // WebSocket traffic keeps the service worker (and the mentions socket) alive from Chrome 116.
    minimum_chrome_version: "116",
    host_permissions: [`${originFor(mode)}/*`],
    // The sidebar, and the icon on its collapsed tab, are shown in hunts' pages. At a URL that
    // changes each session (runtime.getURL gives it), so no other site can load them, or tell
    // that you have the extension.
    web_accessible_resources: [
      {resources: ["sidebar.html", "icon/32.png"], matches: ["<all_urls>"], use_dynamic_url: true},
    ],
    action: {default_title: "WOW"},
    // WOW's site tells the extension about this browser's push notifications (src/lib/extension.ts).
    externally_connectable: {matches: [`${originFor(mode)}/*`]},
  }),
  vite: ({mode}) => ({
    plugins: [tailwindcss(), authClientForExtension(), noDocs(), noLocaleCookie()],
    define: {
      "import.meta.env.WOW_ORIGIN": JSON.stringify(originFor(mode)),
      "import.meta.env.EXTENSION_ID": JSON.stringify(EXTENSION_ID),
    },
  }),
});

/**
 * The manifest's name and description in each of the app's languages, as Chrome's
 * `_locales/<locale>/messages.json`, from the app's own messages (messages/core/<locale>.json).
 * Chrome writes locales with an underscore (pt_BR); a language without them falls back to English.
 */
function chromeLocales() {
  const root = resolve(import.meta.dirname, "..");
  const settings = JSON.parse(
    readFileSync(resolve(root, "project.inlang/settings.json"), "utf8")
  ) as {locales: string[]};
  return settings.locales.flatMap(locale => {
    let messages: Record<string, unknown>;
    try {
      messages = JSON.parse(
        readFileSync(resolve(root, `messages/core/${locale}.json`), "utf8")
      ) as Record<string, unknown>;
    } catch {
      return [];
    }
    const text = (key: string) => (typeof messages[key] === "string" ? messages[key] : undefined);
    const name = text("core_ext_manifest_name");
    const description = text("core_ext_manifest_description");
    if (!name || !description) return [];
    return [
      {
        relativeDest: `_locales/${locale.replace("-", "_")}/messages.json`,
        contents: JSON.stringify({name: {message: name}, description: {message: description}}),
      },
    ];
  });
}

/**
 * The website's better-auth client reads the session cookie. In the extension, whoever is signed
 * in is the extension's OAuth user, so shared components that ask `authClient.useSession()` get
 * extension/lib/auth-client.ts instead, however they import it.
 */
function authClientForExtension() {
  const website = resolve(import.meta.dirname, "../src/lib/auth-client.ts");
  const extension = resolve(import.meta.dirname, "lib/auth-client.ts");
  return {
    name: "wow:extension-auth-client",
    enforce: "pre" as const,
    async resolveId(
      this: {
        resolve: (id: string, importer?: string, options?: object) => Promise<{id: string} | null>;
      },
      source: string,
      importer: string | undefined
    ) {
      if (!source.includes("auth-client") || importer === extension) return null;
      const resolved = await this.resolve(source, importer, {skipSelf: true});
      return resolved?.id.split("?")[0] === website ? extension : null;
    },
  };
}

/**
 * The docs' pages (MDX) come along with the skeletons module the workspace code shows while
 * loading, but the extension never shows docs: they're left out rather than compiled.
 */
function noDocs() {
  return {
    name: "wow:extension-no-docs",
    enforce: "pre" as const,
    load(id: string) {
      if (id.endsWith(".mdx?raw")) return "export default '';";
      if (id.endsWith(".mdx")) return "export default function Doc() { return null; }";
      return null;
    },
  };
}

/**
 * Paraglide keeps the language in a cookie (project.inlang). The extension never does
 * (lib/locale.ts): in a hunt's page that would be a cookie of the hunt's site. Its cookie code is
 * left out of the build, so nothing in the extension can read or write `document.cookie` for it.
 */
function noLocaleCookie() {
  const runtime = resolve(import.meta.dirname, "../src/paraglide/runtime.js");
  return {
    name: "wow:extension-no-locale-cookie",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      if (id.split("?")[0] !== runtime) return null;
      const flag = "const TREE_SHAKE_COOKIE_STRATEGY_USED = true;";
      if (!code.includes(flag)) {
        throw new Error("Paraglide's runtime changed: update noLocaleCookie in wxt.config.ts");
      }
      return code.replace(flag, "const TREE_SHAKE_COOKIE_STRATEGY_USED = false;");
    },
  };
}
