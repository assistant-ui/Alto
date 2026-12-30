import { shortcutKey } from "../../packages/ui/src/input/keys.ts";

export function installTheme() {
  // D switches light and dark as in the shell. Load the kit on the first press or before
  // the page draws if a theme was saved. Match the fade in shift.
  const theme = () => import("../../packages/ui/src/kit/theme.tsx");
  const themeKept = (() => {
    try {
      return localStorage.getItem("theme");
    } catch {
      return null;
    }
  })();
  // Not awaited: the kit imports the stub client, so each would wait for the other. The page is held from showing instead.
  if (themeKept) {
    const page = document.documentElement.style;
    page.colorScheme = themeKept;
    page.visibility = "hidden";
    void theme().finally(() => (page.visibility = ""));
  }
  const fade = document.createElement("style");
  fade.textContent = "::view-transition-old(root), ::view-transition-new(root) { animation-duration: 300ms; animation-timing-function: ease-in-out; }";
  document.head.append(fade);
  document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (shortcutKey(e) !== "d" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
    void theme().then(({ isDark, setDark }) => {
      const change = () => setDark(!isDark());
      if (typeof document.startViewTransition !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
      document.startViewTransition(async () => {
        change();
        await new Promise((drawn) => setTimeout(drawn));
      });
    });
  });
}
