import {baseLocale, getLocale, getTextDirection} from "@/paraglide/runtime";

/**
 * For components that only take a physical side (HeroUI's drawers, badges and hover cards): the
 * side where a line of text starts and ends in the app's language, so they mirror right to left.
 * Read at render (the server's language is per request).
 */
export function startSide(): "left" | "right" {
  return getTextDirection() === "rtl" ? "right" : "left";
}

export function endSide(): "left" | "right" {
  return getTextDirection() === "rtl" ? "left" : "right";
}

/**
 * Text from people (a puzzle's name, an answer, a name) for a sentence in a message: isolated
 * (Unicode FSI…PDI) in a right-to-left language, so "Crossword Clash?" inside Arabic keeps its "?"
 * at its own end. In a left-to-right language it's unchanged.
 */
export function isolate(text: string): string;
export function isolate(text: string | null | undefined): string | null | undefined;
export function isolate(text: string | null | undefined) {
  return text && getTextDirection() === "rtl" ? `⁨${text}⁩` : text;
}

/**
 * The locale for dates and numbers formatted with Intl directly (not through use-intl): in English,
 * the browser's own (as always, so a British browser keeps its day-first dates); in another of the
 * app's languages, that language, so an Arabic page doesn't show "5:54 AM".
 */
export function intlLocale(): string | undefined {
  const locale = getLocale();
  return locale === baseLocale ? undefined : locale;
}
