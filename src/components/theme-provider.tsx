import {ScriptOnce} from "@tanstack/react-router";
import {createContext, useContext, useEffect, useState} from "react";
import {flushSync} from "react-dom";
import {useLocalStorage} from "usehooks-ts";

type Theme = "dark" | "light" | "system";

type ThemeProviderProps = {children: React.ReactNode; defaultTheme?: Theme; storageKey?: string};

type ThemeProviderState = {theme: Theme; setTheme: (theme: Theme) => void};

const initialState: ThemeProviderState = {theme: "system", setTheme: () => null};

const ThemeProviderContext = createContext<ThemeProviderState>(initialState);

/** On <html> while the theme changes; styles.css makes that view transition a spreading circle. */
const THEME_TRANSITION = "data-theme-transition";
let lastPress: {x: number; y: number} | null = null;

export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "vite-ui-theme",
  ...props
}: ThemeProviderProps) {
  const [theme, setTheme] = useLocalStorage<Theme>(storageKey, defaultTheme, {
    initializeWithValue: false,
  });

  useEffect(() => {
    const root = window.document.documentElement;

    root.classList.remove("light", "dark");

    if (theme === "system") {
      // Follow OS-level light/dark changes while the page is open.
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      const applySystemTheme = () => {
        root.classList.remove("light", "dark");
        root.classList.add(query.matches ? "dark" : "light");
      };
      applySystemTheme();
      query.addEventListener("change", applySystemTheme);
      return () => query.removeEventListener("change", applySystemTheme);
    }

    root.classList.add(theme);
    return undefined;
  }, [theme]);

  // Where you last pressed, so a theme change can spread out from the menu item you chose.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      lastPress = {x: event.clientX, y: event.clientY};
    };
    window.addEventListener("pointerdown", onPointerDown, {capture: true, passive: true});
    return () => window.removeEventListener("pointerdown", onPointerDown, {capture: true});
  }, []);

  /**
   * Switching light/dark, the new theme spreads in a circle from where you chose it (or from the
   * header's corner, by keyboard), with the browser's view transitions (styles.css). Just swaps
   * without them, for reduced motion, or when the colours wouldn't change (dark → system on a
   * dark OS).
   */
  const changeTheme = (next: Theme) => {
    const resolve = (t: Theme) =>
      t === "system" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : t;
    const root = document.documentElement;
    const from = root.classList.contains("dark") ? "dark" : "light";
    const to = resolve(next);
    if (
      from === to ||
      !document.startViewTransition ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      setTheme(next);
      return;
    }
    const {x, y} = lastPress ?? {x: window.innerWidth - 24, y: 24};
    lastPress = null;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );
    root.style.setProperty("--theme-x", `${x}px`);
    root.style.setProperty("--theme-y", `${y}px`);
    root.style.setProperty("--theme-r", `${radius}px`);
    root.setAttribute(THEME_TRANSITION, "");
    const transition = document.startViewTransition(() => {
      root.classList.remove("light", "dark");
      root.classList.add(to);
      flushSync(() => setTheme(next));
    });
    void transition.finished.finally(() => root.removeAttribute(THEME_TRANSITION));
  };

  const value: ThemeProviderState = {theme, setTheme: changeTheme};

  return (
    // oxlint-disable-next-line react/jsx-no-constructed-context-values -- React Compiler memoizes `value` (it only changes with `theme`).
    <ThemeProviderContext {...props} value={value}>
      {/* Apply the stored theme before first paint to avoid a flash of the wrong theme. */}
      <ScriptOnce>
        {`try{var t=JSON.parse(localStorage.getItem(${JSON.stringify(storageKey)}))||${JSON.stringify(defaultTheme)};if(t==="system")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.classList.add(t)}catch(e){}`}
      </ScriptOnce>
      {children}
    </ThemeProviderContext>
  );
}

export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined) throw new Error("useTheme must be used within a ThemeProvider");

  return context;
};

/** The theme actually showing ("system" resolved to the OS setting, and kept up to date). */
export function useResolvedTheme() {
  const {theme} = useTheme();
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia("(prefers-color-scheme: dark)").matches
  );
  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSystemDark(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return theme === "dark" || (theme === "system" && systemDark) ? "dark" : "light";
}
