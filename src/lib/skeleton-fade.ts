/*
 * Content that replaces a loading skeleton fades in, rather than popping in. Every skeleton is a
 * <div aria-busy> (page-skeletons.tsx and the like), so instead of wiring this into each page, one
 * observer watches for a skeleton leaving the page and fades in what's in its place: the elements
 * now beside it in its parent. Held still for reduced motion.
 */

const FADE_MS = 220;
let watching = false;

const isSkeleton = (node: Node): node is Element =>
  node instanceof HTMLDivElement && node.hasAttribute("aria-busy");

export function fadeInAfterSkeletons() {
  if (watching || typeof MutationObserver === "undefined") return;
  watching = true;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  new MutationObserver(records => {
    if (reduced.matches) return;
    const parents = new Set<Node>();
    for (const record of records) {
      for (const node of record.removedNodes) {
        if (isSkeleton(node) || (node instanceof Element && node.querySelector("div[aria-busy]"))) {
          parents.add(record.target);
        }
      }
    }
    for (const parent of parents) {
      if (!(parent instanceof Element) || !parent.isConnected) continue;
      for (const child of parent.children) {
        if (!(child instanceof HTMLElement) || child.hasAttribute("aria-busy")) continue;
        child.animate([{opacity: 0}, {opacity: 1}], {duration: FADE_MS, easing: "ease-out"});
      }
    }
  }).observe(document.body, {childList: true, subtree: true});
}
