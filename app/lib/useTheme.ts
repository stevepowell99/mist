import { useState, useEffect, useCallback } from "react";

export type Theme = "light" | "dark" | "auto";

/** Where the chosen theme is kept; `root.tsx` reads it before the page paints. */
export const STORAGE_KEY = "mist-theme";

/** The app's theme until someone chooses another: the operating system's
 *  light or dark (Steve, 1 December 2026). `root.tsx` applies the same default
 *  before hydration. */
export const DEFAULT_THEME: Theme = "auto";

export function useTheme() {
  const [theme, setThemeState] = useState<Theme>(DEFAULT_THEME);

  // Read the stored theme after hydration to avoid a server/client mismatch.
  // The page already wears it (root.tsx's script), so only the state follows;
  // writing the attribute from the initial state would flash the default.
  useEffect(() => {
    const stored = localStorage.getItem(STORAGE_KEY) as Theme | null;
    if (stored && stored !== theme) setThemeState(stored); // eslint-disable-line react-hooks/set-state-in-effect
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    localStorage.setItem(STORAGE_KEY, t);
    document.documentElement.setAttribute("data-theme", t);
  }, []);

  return { theme, setTheme };
}
