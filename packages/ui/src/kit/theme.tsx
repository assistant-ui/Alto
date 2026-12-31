// Light or dark. An app follows the system, or the shell it is in, through prefers-color-scheme; `ThemeToggle` lets a
// person have this app the other way. What they chose stays in this browser, which forgets it when it clears the app's data.
import { Moon02Icon, Sun03Icon } from "@hugeicons/core-free-icons";
import { useSyncExternalStore } from "react";
import { IconButton } from "./icon-button";

// None on a server.
const SYSTEM = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
const KEY = "theme";
const changed = new Set<() => void>();
const kept = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();
let chosen = kept === "light" || kept === "dark" ? kept : undefined;

/** Whether the browser knows `update`, which then is one of these on a screen and on paper. Safari before 17 and Chromium before 113 don't: nothing said of it is true there. */
const KNOWS_UPDATE = !!globalThis.matchMedia?.("(update), (update: none)").matches;
/** CSS whose prefers-color-scheme answers as `theme`, and on paper, which has no `update`, as light. */
export const themed = (css: string, theme: "light" | "dark") => {
  const [on, off] = theme === "dark" && KNOWS_UPDATE ? ["(update)", "(not (update))"] : ["(min-width: 0px)", "(max-width: 0px)"];
  return css.replace(/\(prefers-color-scheme:\s*(light|dark)\)/g, (_, of) => (of === theme ? on! : off!));
};

/** What each rule about the system's theme said before this changed it. */
const said = new WeakMap<CSSMediaRule, string>();
/** Every prefers-color-scheme in the page's CSS answers as what was chosen, so an app's CSS needs nothing for the toggle. */
function apply() {
  document.documentElement.style.colorScheme = chosen ?? "";
  const visit = (rules: CSSRuleList) => {
    for (const rule of rules) {
      if (rule instanceof CSSMediaRule) {
        const text = said.get(rule) ?? rule.media.mediaText;
        if (text.includes("prefers-color-scheme")) {
          said.set(rule, text);
          const next = chosen ? themed(text, chosen) : text;
          if (rule.media.mediaText !== next) rule.media.mediaText = next;
        }
      }
      if (rule instanceof CSSGroupingRule) visit(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      visit(sheet.cssRules);
    } catch {
      // Another site's: its rules can't be read.
    }
  }
}
if (typeof document !== "undefined") {
  apply();
  // CSS that comes later, with a part of the app that is loaded when it is opened.
  new MutationObserver(() => chosen && apply()).observe(document.head, { childList: true });
  addEventListener("load", () => chosen && apply(), true);
  SYSTEM.addEventListener("change", () => changed.forEach((tell) => tell()));
}

export const isDark = () => (chosen ? chosen === "dark" : SYSTEM.matches);
export function setDark(dark: boolean) {
  // The same as the system is following it again.
  chosen = dark === SYSTEM.matches ? undefined : dark ? "dark" : "light";
  try {
    if (chosen) localStorage.setItem(KEY, chosen);
    else localStorage.removeItem(KEY);
  } catch {
    // It holds until the page closes.
  }
  apply();
  changed.forEach((tell) => tell());
}
export const useDark = () => useSyncExternalStore((tell) => (changed.add(tell), () => changed.delete(tell)), isDark, () => false);

/** The sun and the moon trade places. */
export function ThemeToggle({ className }: { className?: string }) {
  const dark = useDark();
  return <IconButton swap icon={dark ? Sun03Icon : Moon02Icon} label={dark ? "Light theme" : "Dark theme"} className={className} onClick={() => setDark(!dark)} />;
}
