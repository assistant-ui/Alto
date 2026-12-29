// What a person left in the apps of this device, as they sign out. An open app hears of the sign-out and clears its own
// (alto-ui/own-kept); one that is closed can't, so Alto erases it there, on the app's erase page, with no app opened.
// Before that, what an open app is still sending to its file goes first: it would be lost with the sign-in.
import { listApps } from "../apps/records/store";
import { lastWord, unsentIn } from "../apps/updates/build-moves";
import { personNow } from "../account/session";
import { signOut } from "../account/sign-in/sign-out";
import { askSure } from "../files/trash/delete-question";
import { eraseOwn, openFrames } from "../runtime/sandbox/erase";
import { sayWhile } from "./say";
import { noteSigningOut } from "../account/sign-in/signing-out";

/** Pages at once: each is a site of its own to load, beside the page the person sees. */
const AT_ONCE = 3;
/** Erases what the apps that ran here (`only`: these of them) keep for a person alone, up to `before`. The ids of those that couldn't be reached. */
export async function forgetInApps(before: number, only?: readonly string[]): Promise<string[]> {
  const apps = (await listApps()).filter((app) => app.sandbox && (!only || only.includes(app.id)));
  const missed: string[] = [];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let app = apps.shift(); app; app = apps.shift()) {
        const { id } = app;
        await eraseOwn(app, before).catch(() => missed.push(id));
      }
    }),
  );
  return missed;
}

/** How long what is on its way may take before the person is asked. */
const SAVE_MS = 8_000;
/** How long they have to answer. Nobody who walked away stays signed in, nor does an app keep them so. */
const ANSWER_MS = 20_000;
let leaving = false;
/**
 * Signs out, as the person pressed. What an open app has not saved yet is waited for, and they are asked before it is lost.
 * From the press on it has an end, which every tab goes by (signing-out.ts), and a tab that closes meanwhile makes it now.
 * Only Cancel keeps them signed in.
 */
export async function signOutOnceSaved(): Promise<void> {
  const user = personNow();
  if (leaving) return;
  if (!user) return signOut();
  leaving = true;
  const closes = () => noteSigningOut({ user, by: Date.now() });
  window.addEventListener("pagehide", closes);
  try {
    // Apps that don't answer take some seconds of their own.
    noteSigningOut({ user, by: Date.now() + SAVE_MS + ANSWER_MS });
    const frames = () => [...openFrames().values()].flatMap((its) => [...its]);
    await lastWord(frames());
    if (await unsentIn(frames())) {
      let stopped = false;
      const until = Date.now() + SAVE_MS;
      const said = sayWhile("Saving your last changes before you sign out", () => (stopped = true));
      let unsent = true;
      while (!stopped && unsent && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 500));
        unsent = await unsentIn(frames());
      }
      said();
      if (!stopped && unsent) {
        const by = Date.now() + ANSWER_MS;
        noteSigningOut({ user, by });
        stopped = !(await askSure({ title: "Sign out without saving?", text: "Your last changes in an open app aren't saved yet. If you sign out now, they're lost.", by, action: "Sign out", goesOn: true }));
      }
      if (stopped) return noteSigningOut(undefined);
    }
    signOut();
  } finally {
    window.removeEventListener("pagehide", closes);
    leaving = false;
  }
}
