// The one script of the worker's own pages (members-only.ts SIGN_IN_SCRIPT). The members-only refusal's Sign in is the
// shell's own signIn(), once only and keeping the #fragment. The Discord gate's page (discord-gate.ts) keeps the #fragment
// the same way on its way to Discord, and looks again when someone comes back from the invite or from another window.
// Built with the landing page, whose files are for everyone.
import { altoDesktop } from "../src/lib/alto-desktop";
import { keepReturn, leave, resumeHandoff, signIn } from "../src/account/sign-in/sign-in";

resumeHandoff();

document.getElementById("sign-in")?.addEventListener("click", (e) => {
  e.preventDefault();
  signIn();
});

/**
 * Alto for Mac's window goes to no other website, and Discord comes back to the browser it began in: there it begins and ends
 * in the person's browser. The app hands that every address but alto-os.com's own, and www leads to it.
 */
const inBrowser = (to: URL) => {
  // its end says to come back here, and tells a browser signed in with another account
  to.searchParams.set("return", join!.dataset.done ?? "/");
  return `https://www.alto-os.com${to.pathname}${to.search}`;
};

const join = document.querySelector<HTMLAnchorElement>("a#join");
join?.addEventListener("click", (e) => {
  e.preventDefault();
  const to = new URL(join.href);
  // not leave(): this page stays, and a second press opens the browser again
  if (altoDesktop() && to.pathname !== "/api/auth/login") return location.assign(inBrowser(to));
  // The link's key is for the file's page, which Discord comes back to, not for the pages on the way.
  keepReturn(join.dataset.back! + location.hash);
  // Signed out, the way starts at sign-in, which an installed app does through Safari. Alto for Mac comes back here from it,
  // to this page's signed-in button: its window can't go on to Discord.
  if (to.pathname === "/api/auth/login") signIn(altoDesktop() ? join.dataset.back! + location.hash : to.searchParams.get("return")!);
  else leave(to.href);
});

const check = document.querySelector<HTMLAnchorElement>("a#check");
if (join || check) {
  let away = false;
  const look = (isAway: boolean) => {
    if (isAway) away = true;
    // The invite's page looks again at Discord; the gate's page only loads again: joining may have ended in Safari.
    else if (away) {
      const to = new URL(check ? check.href : join!.dataset.back! + location.hash, location.href);
      // At a link with a #key that is this very address: replace() would only jump within the page.
      if (to.href === location.href) location.reload();
      else location.replace(to);
    }
  };
  document.addEventListener("visibilitychange", () => look(document.visibilityState === "hidden"));
  // a Mac's window beside the browser is never hidden
  if (altoDesktop()) for (const event of ["blur", "focus"]) addEventListener(event, () => look(event === "blur"));
}
