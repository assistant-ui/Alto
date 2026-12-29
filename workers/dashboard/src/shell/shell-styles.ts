// The shell's stylesheet (index.html's /assets/index-*.css) can fail to load while its scripts don't: a deploy
// between the page and its files, or the file's request refused for a moment (the shell's files are for members, and
// a sign-in renewing as the page loads can leave one request without it). The page asks for it again by itself
// (entry-retry.ts). As the shell starts it checks that its sheet applied (tailwind.css sets --alto-shell-css); when it
// still hasn't after those tries, a notice offers a reload, which an installed app on iOS has no button for. Either way
// it files that the sheet failed. Safari also runs the shell while the sheet is still on its way, and draws nothing until it is
// there: a sheet that is only late files nothing and gets no notice, however late. What runs after this check can't rely on the stylesheet: the notice styles itself.
import { notice } from "../lib/stale-chunks";

/** A little more than entry-retry.ts's tries take. */
const TRIES_MS = 20_000;
const applied = () => getComputedStyle(document.documentElement).getPropertyValue("--alto-shell-css").trim() === "1";

export function ensureShellStyles(fileError: (code: "shell-css", message: string) => void): void {
  // In dev, Vite puts the styles in with the script that imports them.
  if (!import.meta.env.PROD || applied()) return;
  let started: number | undefined;
  const file = (what: string) => {
    if (window.altoSheetFailed) fileError("shell-css", `The shell's stylesheet didn't ${what}`);
  };
  const timer = setInterval(() => {
    if (applied()) {
      clearInterval(timer);
      return file("apply as the page loaded; it did when asked again");
    }
    // Still on its way, however long that takes: the page's load waits for it.
    if (!window.altoSheetFailed && document.readyState !== "complete") return;
    started ??= Date.now();
    if (Date.now() - started < TRIES_MS) return;
    clearInterval(timer);
    notice();
    file("load, nor when asked again: offered a reload");
  }, 500);
}
