// A sign-in that didn't finish: aui-auth sends the browser to /?error=<code> (worker.ts errorPath), whether its own way
// back failed or accounts sent the error. Taken out of the address as the page starts; the shell says it, with Sign in
// (account/sign-in/sign-in-problem-dialog.tsx). A link can write any code, so only the words here are ever shown.
import { backTo, cameBack } from "./sign-in";

const AWAY = "Alto can't reach the sign-in service right now. Try again in a moment.";
const WORDS: Record<string, string> = {
  // The browser that comes back isn't the one it began in, as when a mail's link opens in the mail app, or its ten minutes are over.
  invalid_state: "That sign-in started in another browser, or more than 10 minutes ago. Sign in here to go on.",
  invalid_grant: "That sign-in took too long, or was used already. Sign in again.",
  access_denied: "The sign-in was cancelled. Sign in when you want to go on.",
  accounts_unavailable: AWAY,
  unproven_origin: AWAY,
  temporarily_unavailable: AWAY,
  server_error: AWAY,
};

/** What to say, and where the person was going when they pressed Sign in, if that was in this browser. */
export interface SignInProblem {
  text: string;
  back: string;
}

let problem: SignInProblem | undefined;
export const signInProblem = () => problem;

/** As the page starts: puts the #fragment back that a finished sign-in's redirect dropped, or takes out that one failed. */
export function backFromSignIn() {
  cameBack();
  const url = new URL(location.href);
  const code = url.pathname === "/" ? url.searchParams.get("error") : null;
  const back = backTo(code !== null);
  if (code === null) return void (back && !location.hash && history.replaceState(history.state, "", back));
  url.searchParams.delete("error");
  history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  problem = { text: Object.hasOwn(WORDS, code) ? WORDS[code]! : "That sign-in didn't go through. Sign in again.", back: back ?? "/" };
}
