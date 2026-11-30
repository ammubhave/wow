import {useEffect} from "react";

/*
 * A list's highlight slides from item to item as you arrow through it, instead of jumping. Used by
 * the command menu (⌘K). One highlight element sits behind the items and moves to whichever is
 * focused; the items' own focused background is turned off while it's there (styles.css). Without
 * it (reduced motion), the items highlight themselves as usual.
 */

/** Slides a highlight behind the focused item of the list matched by `listSelector`, while `on`. */
export function useSlidingHighlight(on: boolean, listSelector: string) {
  useEffect(() => {
    if (!on || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return undefined;
    let list: HTMLElement | null = null;
    let highlight: HTMLDivElement | null = null;
    let observer: MutationObserver | undefined;
    const place = () => {
      if (!list || !highlight) return;
      const item = list.querySelector<HTMLElement>('[data-focused="true"]');
      if (!item) {
        highlight.style.opacity = "0";
        return;
      }
      const listBox = list.getBoundingClientRect();
      const box = item.getBoundingClientRect();
      highlight.style.opacity = "1";
      highlight.style.height = `${box.height}px`;
      highlight.style.width = `${box.width}px`;
      highlight.style.transform = `translate(${box.left - listBox.left + list.scrollLeft}px, ${box.top - listBox.top + list.scrollTop}px)`;
    };
    // The list renders a frame after the dialog opens.
    const frame = requestAnimationFrame(() => {
      list = document.querySelector<HTMLElement>(listSelector);
      if (!list) return;
      highlight = document.createElement("div");
      highlight.className = "wow-sliding-highlight";
      highlight.setAttribute("aria-hidden", "true");
      list.insertBefore(highlight, list.firstChild);
      list.dataset.slidingHighlight = "";
      place();
      observer = new MutationObserver(place);
      observer.observe(list, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ["data-focused"],
      });
    });
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      highlight?.remove();
      if (list) delete list.dataset.slidingHighlight;
    };
  }, [on, listSelector]);
}
