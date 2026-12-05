import {useEffect, useState} from "react";

/** What this module last put in front of the page's title, so it can be taken off again exactly. */
let applied = "";
/**
 * Each part of the prefix, by who sets it, in the order they show: the bell's unread count first,
 * then the page's own (a solved puzzle's ✓).
 */
const SLOTS = ["bell", "page"] as const;
type Slot = (typeof SLOTS)[number];
const parts = new Map<Slot, string>();

/** Puts the current prefix in front of the page's own title (replacing the last one put there). */
function applyPrefix() {
  const current = document.title;
  const base = applied && current.startsWith(applied) ? current.slice(applied.length) : current;
  applied = SLOTS.map(slot => parts.get(slot) ?? "").join("");
  const next = applied + base;
  if (current !== next) document.title = next;
}

let titleObserver: MutationObserver | null = null;

/**
 * Puts `prefix` in front of the tab's title (in its `slot`), and keeps it there as pages set their
 * own titles. Taken off again when the prefix changes or the caller unmounts.
 */
export function useTitlePrefix(prefix: string, slot: Slot = "bell") {
  useEffect(() => {
    parts.set(slot, prefix);
    applyPrefix();
    // A navigation replaces the <title>: put the prefix back on the new one.
    if (!titleObserver) {
      titleObserver = new MutationObserver(applyPrefix);
      titleObserver.observe(document.head, {subtree: true, childList: true, characterData: true});
    }
    return () => {
      parts.delete(slot);
      applyPrefix();
      if (parts.size === 0) {
        titleObserver?.disconnect();
        titleObserver = null;
      }
    };
  }, [prefix, slot]);
}

/** Since when this tab has been in the background, or null while it's in view. */
export function useHiddenSince() {
  const [hiddenSince, setHiddenSince] = useState<number | null>(() =>
    document.hidden ? Date.now() : null
  );
  useEffect(() => {
    const onChange = () => setHiddenSince(document.hidden ? Date.now() : null);
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return hiddenSince;
}

const ICON_SELECTOR = 'link[rel="icon"]';
let dotted: string | null = null;

/** The site icon with a red dot in its corner, as a data URL (made once). */
async function dottedIcon() {
  if (dotted) return dotted;
  const image = new Image();
  image.src = "/favicon-32.png";
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  // No canvas (blocked by a privacy extension): no dot.
  if (!context) throw new Error("No 2D canvas");
  context.drawImage(image, 0, 0, 32, 32);
  context.beginPath();
  context.arc(24, 8, 7, 0, Math.PI * 2);
  context.fillStyle = "#e7000b";
  context.fill();
  context.lineWidth = 2;
  context.strokeStyle = "#ffffff";
  context.stroke();
  dotted = canvas.toDataURL("image/png");
  return dotted;
}

/**
 * While `on`, the tab's icon gets a red dot (something unread), next to the count in the title.
 * The page's own icons come back when it's off. Kept on as navigations re-render the head.
 */
export function useFaviconDot(on: boolean) {
  useEffect(() => {
    if (!on) return undefined;
    let cancelled = false;
    let observer: MutationObserver | undefined;
    const originals = new Map<HTMLLinkElement, string>();
    const start = async () => {
      const url = await dottedIcon();
      if (cancelled) return;
      const apply = () => {
        for (const link of document.querySelectorAll<HTMLLinkElement>(ICON_SELECTOR)) {
          if (link.href === url) continue;
          originals.set(link, link.href);
          link.href = url;
        }
      };
      apply();
      observer = new MutationObserver(apply);
      observer.observe(document.head, {childList: true, subtree: true, attributes: true});
    };
    // No dot if the icon can't be drawn; the title still counts.
    start().catch(() => {});
    return () => {
      cancelled = true;
      observer?.disconnect();
      for (const [link, href] of originals) link.href = href;
    };
  }, [on]);
}
