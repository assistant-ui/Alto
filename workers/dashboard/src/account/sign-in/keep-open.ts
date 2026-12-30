// Sign in, pressed while an open app holds work that isn't saved (a sign-in that ended while they wrote): this page would take
// it along. So the sign-in goes on in a tab of its own, and this page stays as it is. Once the same person is signed in, its
// apps hear so and save, and the other tab closes (sign-in.ts besideOver).
//
// Somebody else may sign in there. This page is not theirs: it isn't told of them (session.ts onOther), so no app here gets a
// token of theirs, and nothing on it can be seen or pressed. With work that isn't saved it waits for the person it
// is of, or till whoever is here says that it may go.
import { UNSENT_MS } from "../../../../../packages/ui/src/storage/kept-names";
import { LAST_WORD_MS } from "../../apps/updates/build-moves";
import { workOfPage, type Work } from "../../apps/updates/saved-work";
import { pillButton } from "../../components/button";
import { askSure } from "../../files/trash/delete-question";
import { openFrames } from "../../runtime/sandbox/erase";
import { goWithoutFrames } from "../../runtime/sandbox/leave-frame";
import { ownPage } from "../../mini/apps";
import { startWork, textHeld } from "../../shell/tabs/work";
import { sayWhile } from "../../shell/panels/say";
import { accountNow, loadAccount, onAccountChanged, onOther, personOfPage, signedInAgain } from "../session";
import { workHere } from "./left-in-apps";
import { BESIDE, forgetPerson, ownJar } from "./sign-in";
import { noteSigningOut } from "./signing-out";
import { cover } from "./sign-out";

/** How long the look may take before the person hears of it. */
const QUIET_MS = 1_000;
const look = (): Promise<Work> => workHere().catch(() => "unknown" as const);

let looking = false;
/** Signs in, as the person pressed: `leave`s with this page where nothing on it would be lost, else in another tab. */
export async function signInKeeping(leave: () => void): Promise<void> {
  if (looking) return;
  looking = true;
  watch();
  let unsay: (() => void) | undefined;
  const quiet = setTimeout(() => (unsay = sayWhile("Checking that your changes are saved")), QUIET_MS);
  try {
    // Read anew: a page open since its sign-in ended may not know yet, and its apps hear of the next one only as a change.
    const [work, now] = await Promise.all([look(), loadAccount(true)]).finally(() => {
      clearTimeout(quiet);
      unsay?.();
    });
    if (closed) return;
    if (work === "saved") return leave();
    // Out of sight while they sign in in the other tab, this page would load again for a new version of Alto (pwa.ts).
    keep();
    // Signed in again meanwhile, in another tab: the apps only have to connect.
    if (now.status === "signed-in") return signedInAgain(), void untilSaved();
    await beside(leave, work);
  } finally {
    looking = false;
  }
}

/** Starts it in `tab`, just opened and blank, for `user`, whose page stays open here meanwhile. */
function signInBeside(tab: Window, user: string): void {
  forgetPerson();
  noteSigningOut(undefined);
  try {
    // A new tab starts with a copy of this one's.
    tab.sessionStorage.clear();
    tab.sessionStorage.setItem(BESIDE, user);
  } catch {
    // Storage blocked: it stays open, with Home in it.
  }
  // The pages the sign-in leads through get no hold of this one.
  tab.opener = null;
  tab.location.replace(`/api/auth/login?return=${encodeURIComponent("/")}`);
}

let tab: Window | undefined;
/** Whether the sign-in has a tab of its own now: the browser opens one only from a press, and not one after a long wait. */
function opened(): boolean {
  const user = personOfPage();
  // Safari's installed app and Alto Desktop sign in through another browser, and this very page goes on with it.
  if (!user || ownJar()) return false;
  // The one from a press before.
  tab?.close();
  tab = window.open("about:blank", "_blank") ?? undefined;
  if (tab) signInBeside(tab, user);
  return !!tab;
}

async function beside(leave: () => void, work: Work): Promise<void> {
  if (opened()) return;
  const lost = work === "unsaved" ? "Your last changes aren't saved yet." : "An open app didn't say whether your changes are saved.";
  if (!ownJar()) {
    const yes = await askSure({ title: "Sign in in another tab?", text: `${lost} They stay here while you sign in there, and are saved after that.`, action: "Open tab", harmless: true });
    if (!yes || closed || opened()) return;
  }
  const how = ownJar() ? "Signing in closes what is open here, and they're lost." : "Your browser didn't open another tab to sign in. If you sign in in this one, they're lost. To keep them, cancel and allow pop-ups for Alto.";
  if ((await askSure({ title: "Sign in without saving?", text: `${lost} ${how}`, action: "Sign in" })) && !closed) leave();
}

/** Ends that this page counts as at work: once what it held is saved, or its person's day is over, as for all they didn't send (ended.ts). It holds a new version back in every tab of this browser till then. */
let kept: (() => void) | undefined;
function keep(): void {
  if (kept) return;
  const end = startWork();
  const day = setTimeout(() => (kept = void kept?.()), UNSENT_MS);
  kept = () => (clearTimeout(day), end());
  // Heard now: by the time they save, one may be too busy to say so.
  void owes();
}
/** The pages that said they hold something, or were still at it, and haven't said since that it is saved. No answer is no such word. */
const owing = new WeakSet<HTMLIFrameElement>();
/** Whether something here may still be lost. A page that never said it holds anything, and doesn't answer, keeps nobody waiting. */
async function owes(): Promise<boolean> {
  const pages = [...openFrames().values()].flatMap((its) => [...its]);
  await Promise.all(
    pages.map(async (page) => {
      const its = await workOfPage(page, LAST_WORD_MS).catch(() => undefined);
      if (its?.notNow || its?.unsent || its?.busy) owing.add(page);
      else if (its?.known) owing.delete(page);
    }),
  );
  return textHeld() || pages.some((page) => owing.has(page));
}
/** How long until they are asked again: each asking may have an app save. */
const ASK_AGAIN_MS = 5_000;
let asking = false;
async function untilSaved(): Promise<void> {
  // Once, however often the sign-in is read meanwhile.
  if (asking) return;
  asking = true;
  try {
    while (kept && accountNow().status === "signed-in") {
      if (!(await owes())) return (kept = void kept?.());
      await new Promise((again) => setTimeout(again, ASK_AGAIN_MS));
    }
  } finally {
    asking = false;
  }
}

let watching = false;
/** From the first press on: whoever signs in next may be somebody else. */
function watch(): void {
  if (watching) return;
  watching = true;
  onOther(() => (close(), true));
  onAccountChanged(() => {
    if (accountNow().status !== "signed-in") return;
    closed?.();
    closed = undefined;
    void untilSaved();
  });
}

/** Takes the cover off again. */
let closed: (() => void) | undefined;
/** Somebody else is signed in: nothing here shows, and nothing in it can be pressed, until its person is back or it goes. */
function close(): void {
  if (closed) return;
  const title = document.title;
  document.title = "Alto";
  const over = cover("Someone else is signed in now…");
  const mine = (closed = () => {
    document.title = title;
    over.off();
  });
  void look().then((work) => {
    if (closed !== mine) return;
    const go = () => goWithoutFrames(() => location.reload());
    if (work === "saved") return go();
    over.words.textContent = `Someone else is signed in to Alto now, and ${work === "unsaved" ? "the last changes in this tab aren't saved" : "Alto couldn't check whether the last changes in this tab are saved"}. Only the person who made them can save them: once they sign in again in another tab, this one goes on.`;
    const button = document.createElement("button");
    button.type = "button";
    button.className = ownPage() ? "solid-btn" : pillButton;
    button.textContent = "Go on without saving";
    button.onclick = go;
    over.words.after(button);
  });
}
