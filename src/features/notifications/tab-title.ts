import {useEffect, useState} from "react";

/** What this module last put in front of the page's title, so it can be taken off again exactly. */
let applied = "";

/**
 * Puts `prefix` in front of the tab's title, and keeps it there as pages set their own titles.
 * Taken off again when the prefix changes or the caller unmounts.
 */
export function useTitlePrefix(prefix: string) {
  useEffect(() => {
    const apply = () => {
      const current = document.title;
      const base = applied && current.startsWith(applied) ? current.slice(applied.length) : current;
      applied = prefix;
      const next = prefix + base;
      if (current !== next) document.title = next;
    };
    apply();
    // A navigation replaces the <title>: put the prefix back on the new one.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, {subtree: true, childList: true, characterData: true});
    return () => {
      observer.disconnect();
      if (applied && document.title.startsWith(applied)) {
        document.title = document.title.slice(applied.length);
      }
      applied = "";
    };
  }, [prefix]);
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
