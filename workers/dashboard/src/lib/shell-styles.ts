// The shell's stylesheet (index.html's /assets/index-*.css) can fail to load while its scripts don't: a deploy
// between the page and its files, or the file's request refused for a moment (the shell's files are for members, and
// a sign-in renewing as the page loads can leave one request without it). Nothing keeps a failed answer, but the page
// stays unstyled until it reloads, and an installed app on iOS has no reload. So as the shell starts it checks that
// its sheet applied (styles.css sets --appos-shell-css); if not, it asks for the sheet once more, and if that fails too
// it reloads as for a stale chunk (once in 10 minutes; with an app open, a notice offers it). Either way it files that it happened.
// What runs after this check can't rely on styles.css: the notice styles itself.
import { reloadOrNotice } from "./stale-chunks";

const applied = () => getComputedStyle(document.documentElement).getPropertyValue("--appos-shell-css").trim() === "1";

/** The sheet again, under a new query so no cache answers with the failure; true once it loaded. */
function loadAgain(link: HTMLLinkElement): Promise<boolean> {
  const again = link.cloneNode() as HTMLLinkElement;
  const url = new URL(link.href);
  url.searchParams.set("again", Date.now().toString(36));
  again.href = url.pathname + url.search;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => done(false), 15_000);
    function done(ok: boolean) {
      clearTimeout(timer);
      again.onload = again.onerror = null;
      if (ok) link.remove();
      else again.remove();
      resolve(ok);
    }
    again.onload = () => done(true);
    again.onerror = () => done(false);
    link.after(again);
  });
}

export function ensureShellStyles(fileError: (code: string, message: string) => void): void {
  // In dev, Vite puts the styles in with the script that imports them.
  if (!import.meta.env.PROD || applied()) return;
  const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"][href^="/assets/"]')];
  if (links.length === 0) return;
  void Promise.all(links.map(loadAgain)).then(() => {
    if (applied()) return fileError("shell-css", "The shell's stylesheet didn't apply as the page loaded; it did when asked again");
    const reloading = reloadOrNotice();
    fileError("shell-css", `The shell's stylesheet didn't load, nor when asked again: ${reloading ? "reloading" : "offered a reload"}`);
  });
}
