// Checks every translation against English (messages/<area>/en.json): the same keys, the same
// {variables} and {#markup}, and for plural messages every plural category the language uses
// (Intl.PluralRules). A missing message is allowed (it falls back to English) but reported.
//
// Usage: node scripts/check-translations.mjs [--strict]   (--strict: missing messages fail too)
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";

const root = new URL("..", import.meta.url).pathname;
const settings = JSON.parse(readFileSync(join(root, "project.inlang/settings.json"), "utf8"));
const strict = process.argv.includes("--strict");
const areas = [
  ".",
  ...readdirSync(join(root, "messages"), {withFileTypes: true})
    .filter(d => d.isDirectory())
    .map(d => d.name),
];

const read = path => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error(`${path}: ${error.message}`, {cause: error});
  }
};

/** The {variables} and {#tags}/{/tags} in a message (all its variants). */
function tokens(value) {
  const texts =
    typeof value === "string" ? [value] : value.flatMap(v => Object.values(v.match ?? {}));
  const set = new Set();
  for (const text of texts) for (const match of text.matchAll(/\{[#/]?[\w]+\}/g)) set.add(match[0]);
  return [...set].toSorted().join(" ");
}

let errors = 0;
let missing = 0;
for (const locale of settings.locales.filter(l => l !== settings.baseLocale)) {
  const categories = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  for (const area of areas) {
    const en = read(join(root, "messages", area, `${settings.baseLocale}.json`));
    if (!en) continue;
    const tr = read(join(root, "messages", area, `${locale}.json`)) ?? {};
    const fail = msg => {
      errors++;
      console.error(`✗ ${locale} ${area}: ${msg}`);
    };
    for (const key of Object.keys(tr))
      if (key !== "$schema" && !(key in en)) fail(`${key} is not an English message`);
    for (const [key, value] of Object.entries(en)) {
      if (key === "$schema") continue;
      if (!(key in tr)) {
        missing++;
        if (strict) fail(`${key} is missing`);
        continue;
      }
      const t = tr[key];
      if (typeof value !== typeof t || Array.isArray(value) !== Array.isArray(t)) {
        fail(`${key}: not the same shape as English`);
        continue;
      }
      if (tokens(value) !== tokens(t))
        fail(`${key}: placeholders/markup differ (en: ${tokens(value)} | ${locale}: ${tokens(t)})`);
      if (Array.isArray(t)) {
        for (const variant of t) {
          const selector = variant.selectors?.[0];
          const keys = Object.keys(variant.match ?? {});
          if (!selector || !keys.some(k => k.startsWith(`${selector}=`))) continue;
          for (const category of categories) {
            if (!keys.includes(`${selector}=${category}`))
              fail(`${key}: no "${category}" plural form`);
          }
        }
      }
    }
  }
}
if (missing) console.log(`${missing} message(s) not translated yet (shown in English).`);
if (errors) {
  console.error(`${errors} problem(s).`);
  process.exit(1);
}
console.log("Translations OK.");
