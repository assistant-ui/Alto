// How this person likes pages shown and written, on this device. The page's own storage keeps it: a browser that empties
// that brings back the usual look, and nothing of a page is lost. How a page itself is set is the file's (shared/doc.ts PageLook).
import { useEffect, useState } from "react";

export const SIZES = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
] as const;
export const WIDTHS = [
  { value: "narrow", label: "Narrow" },
  { value: "default", label: "Default" },
  { value: "wide", label: "Wide" },
  { value: "full", label: "Full" },
] as const;
export type Prefs = {
  size: (typeof SIZES)[number]["value"];
  width: (typeof WIDTHS)[number]["value"];
  spell: boolean;
  glass: boolean;
};
const PREFS = "pages.prefs";
function prefsKept(): Prefs {
  // `wide`: how the width was kept while there were two.
  let kept: Partial<Prefs> & { wide?: boolean } = {};
  try {
    kept = JSON.parse(localStorage.getItem(PREFS) ?? "{}") as typeof kept;
  } catch {
    // Nothing kept, or nothing that can be read: the usual look.
  }
  return {
    size: SIZES.find((s) => s.value === kept.size)?.value ?? "default",
    width: WIDTHS.find((w) => w.value === kept.width)?.value ?? (kept.wide === true ? "full" : "default"),
    spell: kept.spell !== false,
    glass: kept.glass === true,
  };
}
/**
 * The glass look, on or off: what floats over the page (its bar, panels, dialogs, menus) is see-through, with the page
 * blurred under it (the styles' [data-glass]). It is said on the document, since a dialog is drawn outside the page; and
 * as the app starts, so the skeleton has the look the page will.
 */
const glassy = (on: boolean) => document.documentElement.toggleAttribute("data-glass", on);
glassy(prefsKept().glass);
export function usePrefs(): [Prefs, (change: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState(prefsKept);
  const show = (next: Prefs) => {
    setPrefs(next);
    glassy(next.glass);
  };
  // Another window changed them.
  useEffect(() => {
    const changed = (e: StorageEvent) => (e.key === PREFS || e.key === null) && show(prefsKept());
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  const change = (to: Partial<Prefs>) => {
    // Over what is kept now: another window may have changed the others.
    let next = { ...prefsKept(), ...to };
    try {
      localStorage.setItem(PREFS, JSON.stringify(next));
    } catch {
      // It holds until the page closes.
      next = { ...prefs, ...to };
    }
    show(next);
  };
  return [prefs, change];
}
