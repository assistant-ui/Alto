// The one script of the worker's own pages (members-only.ts SIGN_IN_SCRIPT). The members-only refusal's Sign in is the
// shell's own signIn(), once only and keeping the #fragment. The Discord gate's page (discord-gate.ts) keeps the #fragment
// the same way on its way to Discord, and looks again when someone comes back from the invite or from another window.
// Built with the landing page, whose files are for everyone.
import { keepHash, leave, resumeHandoff, signIn } from "../src/lib/sign-in";

resumeHandoff();

document.getElementById("sign-in")?.addEventListener("click", (e) => {
  e.preventDefault();
  signIn();
});

const join = document.querySelector<HTMLAnchorElement>("a#join");
join?.addEventListener("click", (e) => {
  e.preventDefault();
  const to = new URL(join.href);
  // The link's key is for the file's page, which Discord comes back to, not for the pages on the way.
  keepHash(join.dataset.back! + location.hash);
  // Signed out, the way starts at sign-in, which an installed app does through Safari.
  if (to.pathname === "/api/auth/login") signIn(to.searchParams.get("return")!);
  else leave(to.href);
});

const check = document.querySelector<HTMLAnchorElement>("a#check");
if (join || check) {
  let away = false;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") away = true;
    // The invite's page looks again at Discord; the gate's page only loads again: joining may have ended in Safari.
    else if (away) {
      const to = new URL(check ? check.href : join!.dataset.back! + location.hash, location.href);
      // At a link with a #key that is this very address: replace() would only jump within the page.
      if (to.href === location.href) location.reload();
      else location.replace(to);
    }
  });
}
