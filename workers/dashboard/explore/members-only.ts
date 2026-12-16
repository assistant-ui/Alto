// The members-only refusal page's one script (members-only.ts SIGN_IN_SCRIPT): its Sign in is the shell's own signIn(),
// once only and keeping the #fragment. Built with the landing page, whose files are for everyone.
import { signIn } from "../src/lib/sign-in";

document.getElementById("sign-in")?.addEventListener("click", (e) => {
  e.preventDefault();
  signIn();
});
