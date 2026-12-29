// How this person likes pages shown and written, on this device. The page's own storage keeps it: a browser that empties
// that brings back the usual look, and nothing of a page is lost. How a page itself is set is the file's (shared/doc.ts PageLook).
import { useState } from "react";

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
  /** What shows beside the writing: the headings at its side, the others' carets, and the comments' marks. */
  rail: boolean;
  carets: boolean;
  marks: boolean;
  spell: boolean;
  /** Markdown typed at a line's start or around words turns into what it stands for. */
  markdown: boolean;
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
    rail: kept.rail !== false,
    carets: kept.carets !== false,
    marks: kept.marks !== false,
    spell: kept.spell !== false,
    markdown: kept.markdown !== false,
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
  const change = (to: Partial<Prefs>) => {
    const next = { ...prefs, ...to };
    setPrefs(next);
    glassy(next.glass);
    try {
      localStorage.setItem(PREFS, JSON.stringify(next));
    } catch {
      // It holds until the page closes.
    }
  };
  return [prefs, change];
}
