// What a person left in the apps of this device, as they sign out. An open app hears of the sign-out and clears its own
// (alto-ui/own-kept); one that is closed can't, so Alto erases it there, on the app's erase page, with no app opened.
// Before that, what an open app is still sending to its file goes first: it would be lost with the sign-in.
import { UNSENT_MS } from "../../../../../packages/ui/src/storage/kept-names";
import type { InstalledApp } from "../../apps/records/model";
import { listApps, updateApp } from "../../apps/records/store";
import { WORK_MS, workIn, workOf, type Work } from "../../apps/updates/saved-work";
import { liveFileTitle } from "../../files/livefile/names";
import { personNow } from "../session";
import { signOut, THIS_WINDOW, UNSAVED_ASK, WINDOW_LOCK } from "./sign-out";
import { unsentOf, unsentOfFilesGone } from "../../files/drafts/local-drafts";
import { inCloud, type LiveFile } from "../../files/livefile/records";
import { askSure } from "../../files/trash/delete-question";
import { eraseEnded, eraseOwn, openFrames } from "../../runtime/sandbox/erase";
import { sayWhile } from "../../shell/panels/say";
import { SHELL_LOCKS } from "../../shell/pwa";
import { textHeld } from "../../shell/tabs/work";
import { noteSigningOut, notedHere } from "./signing-out";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

/**
 * Clears what people left on this device alone, in all three places of it: their words to agents, what the pages of their files
 * keep that the files don't have, and what apps keep for a person. This is the one way to clear it, so that nobody who does
 * forgets a place. `spared`: the people whose words and files stay; an app's own storage names no people (the erase page), and
 * goes by time alone.
 *   "signed-out"  somebody pressed Sign out, at `before`: all that was there then, everybody's, and nothing written since,
 *                 however late this comes, by each thing's own time. So nobody is spared by name.
 *   "ended"       a sign-in ended by itself, at `before` (ended.ts): only the copies of what files have, and what was sent
 *                 to agents and answered.
 *   "day"         a day after that: the rest, once it is a day old, written before `since`: when somebody was signed in again.
 *   "signed-in"   somebody signed in: words, and drafts others took. An app clears its own of others as it opens for them
 *                 (alto-ui/own-kept), and a file that isn't made yet is nobody else's to see (records.ts whose).
 * `again`: the apps that couldn't be reached the last time; the words went then. `missed`: those that couldn't be now.
 */
export function forgetUnsent(when: "signed-out" | "ended" | "day" | "signed-in", spared: readonly string[], before = Date.now(), again?: readonly string[], since = before): { words: Promise<void>; missed: Promise<string[]> } {
  const words = again ? Promise.resolve() : import("../../agents/sessions/agent-commands").then((m) => m.forgetWords(spared, when === "ended", when === "signed-out" ? before : undefined)).catch(() => {});
  return { words, missed: forgetInFiles(when, spared, before, since, again) };
}

async function forgetInFiles(when: Parameters<typeof forgetUnsent>[0], spared: readonly string[], before: number, since: number, only?: readonly string[]): Promise<string[]> {
  const here = personNow();
  // A made file on a host of somebody's own is shown to everybody on this device: nothing of others stays with it.
  const stays = (g: LiveFile) => spared.includes(g.of ?? "") && (g.of === here || !!g.unmade || inCloud(g));
  const goes = (g: LiveFile) => !stays(g) && g.createdAt <= since && !(when === "signed-in" && g.unmade);
  const apps = when === "signed-in" ? [] : (await listApps()).filter((app) => app.sandbox && (!only || only.includes(app.id)));
  const missed = when === "ended" ? [] : await unsentOfFilesGone(goes, when === "day" ? Date.now() - UNSENT_MS : when === "signed-out" ? before : undefined).catch(() => apps.map((app) => app.id));
  /** An app's note of having kept something for one of them, where no page said so again after `before`. */
  const gone = (note: NonNullable<InstalledApp["keepsUnsent"]>[number]) => typeof note !== "string" && !spared.includes(note.user) && note.at <= since;
  // Three erase pages at a time (runtime/sandbox/erase.ts).
  await Promise.all(
    apps.map(async (app) => {
      await (when === "signed-out" ? eraseOwn(app, before) : eraseEnded(app, before, since)).then(
        // What its pages kept of their unsent commands went with it: the app keeps none for them any more.
        // Off the list as it is stored now: somebody else may have been noted on it while this page was waited for. And
        // only a note from before they signed out: one they made since, signed in again, is of what the erase left there.
        () => (when === "ended" ? undefined : updateApp(app.id, { keepsUnsent: (noted) => noted?.filter((note) => !gone(note)) }, { when: (stored) => !!stored.keepsUnsent?.some(gone) })),
        () => missed.push(app.id),
      );
    }),
  );
  return [...new Set(missed)];
}

/** Whether the work in the apps open in this window is saved, and what is typed in Alto's own pages (holdText). */
export const workHere = async (): Promise<Work> => workOf([await workIn([...openFrames().values()].flatMap((its) => [...its])), textHeld() ? "unsaved" : "saved"]);

/** How long the other windows have to answer: as long as their apps may take, and a moment to load the part that asks them. */
const OTHERS_MS = WORK_MS + 1_000;
/**
 * The other windows of this browser. The browser says which there are, by the locks they hold: one that was closed or
 * crashed holds none, and one that is asleep still does.
 */
async function otherWindows(): Promise<Set<string | undefined>> {
  const ask = crypto.randomUUID();
  // Asked from under a lock of its own, by which this window knows itself among them. One from before windows held
  // WINDOW_LOCK holds one of SHELL_LOCKS while a newer version waits, till it is hidden and quiet and agrees to it (pwa.ts agree).
  const held = await navigator.locks.request(ask, async () => (await navigator.locks.query()).held ?? []);
  const here = held.find((lock) => lock.name === ask)?.clientId;
  return new Set(held.flatMap((lock) => ((lock.name === WINDOW_LOCK || SHELL_LOCKS.includes(lock.name ?? "")) && lock.clientId !== here ? [lock.clientId] : [])));
}
/** And in the other windows: each is asked (sign-out.ts answerUnsaved). */
async function workElsewhere(): Promise<Work> {
  const ask = crypto.randomUUID();
  const others = await otherWindows();
  if (!others.size) return "saved";
  const channel = new BroadcastChannel(UNSAVED_ASK);
  let look: ReturnType<typeof setInterval> | undefined;
  try {
    return await new Promise<Work>((done) => {
      const said: Work[] = [];
      const timer = setTimeout(() => done(workOf([...said, "unknown"])), OTHERS_MS);
      // One that closes before it answers isn't waited for: whoever asked asks again (sure), those that are left.
      look = setInterval(() => void otherWindows().then((now) => [...others].some((id) => !now.has(id)) && (clearTimeout(timer), done("unknown")), () => {}), 250);
      channel.onmessage = ({ data }: MessageEvent<{ answer?: unknown; work?: unknown; unsaved?: unknown }>) => {
        if (data?.answer !== ask) return;
        // One of the version before says only `unsaved`, and false also for an app that didn't answer it: not known.
        said.push(data.unsaved === true && data.work !== "unknown" ? "unsaved" : data.work === "saved" ? "saved" : "unknown");
        if (said.length >= others.size) (clearTimeout(timer), done(workOf(said)));
      };
      channel.postMessage({ ask, from: THIS_WINDOW });
    });
  } finally {
    clearInterval(look);
    channel.close();
  }
}

/** How long what is on its way may take before the person is asked. */
const SAVE_MS = 8_000;
/** How long it may take before they hear why they aren't signed out yet. */
const QUIET_MS = 1_000;
/** How long the look at what closed pages left takes at most (local-drafts.ts unsentOf): each app's erase page has 3 s from when it starts, three at a time (erase.ts unsentKept); one not through by then is not known, and what the others said counts. */
const CLOSED_MS = 5_000;
/** How long they have to answer. Nobody who walked away stays signed in, nor does an app keep them so. */
const ANSWER_MS = 20_000;

/** `look`, or "unknown" where it fails or takes longer than `ms`. */
const known = <T>(look: Promise<T>, ms: number): Promise<T | "unknown"> => Promise.race([look.catch(() => "unknown" as const), new Promise<"unknown">((late) => setTimeout(late, ms, "unknown"))]);

/** What the pages of `user`'s files that are closed left on this device and the files don't have, in words for the question. None: nothing. */
async function leftWords(user: string, gone: AbortSignal): Promise<{ kept: boolean; text: string } | undefined> {
  const { kept, unknown } = await unsentOf(user, CLOSED_MS, gone);
  if (!kept.length && !unknown.length) return undefined;
  const apps = await listApps();
  const named = (files: typeof kept) => {
    const names = files.map((g) => quotedName(liveFileTitle(g, apps.find((a) => a.id === g.app))));
    return names.length === 1 ? names[0]! : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} more files`;
  };
  const it = (files: typeof kept) => (files.length === 1 ? "it" : "them");
  // Known to have something, and not known (the check got no answer, as with no network): each said as what it is.
  const has = kept.length ? `Your last changes to ${named(kept)} may not be saved: they are on this device only. If you sign out now, they're gone. To save them, cancel and open ${it(kept)} while you're connected.` : "";
  const may = unknown.length ? `Alto couldn't check ${named(unknown)} for changes that are on this device only. If there are any and you sign out now, they're gone. To be sure, cancel, connect and open ${it(unknown)}.` : "";
  return { kept: kept.length > 0, text: [has, may].filter(Boolean).join(" ") };
}

/**
 * Whether to sign `user` out. Without a question only where every place that can hold work of theirs said that it is saved:
 * the apps open here and in the other windows and what is typed in Alto's own pages there (workHere), waited for up to SAVE_MS,
 * and what closed pages left on this device. A place that
 * doesn't answer, or fails, is not known, and the person is asked. False: they said Cancel.
 */
async function sure(user: string): Promise<boolean> {
  // Till the question, every tab waits (signing-out.ts).
  noteSigningOut({ user, by: Date.now() + SAVE_MS + CLOSED_MS + ANSWER_MS });
  let windows: [Work, Work] = ["unknown", "unknown"];
  let over = false;
  const look = async () => {
    for (; !over; await new Promise((r) => setTimeout(r, 500))) {
      const both = await Promise.all([known(workHere(), SAVE_MS), known(workElsewhere(), SAVE_MS)]);
      if (over) return;
      windows = both;
      if (workOf(both) === "saved") return;
    }
  };
  let left: Awaited<ReturnType<typeof leftWords>> | "unknown";
  const gone = new AbortController();
  let unsay: (() => void) | undefined;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  try {
    const cancelled = new Promise<true>((stop) => {
      quiet = setTimeout(() => (unsay = sayWhile("Checking that your changes are saved", () => stop(true))), QUIET_MS);
    });
    if ((await Promise.race([cancelled, known(look(), SAVE_MS)])) === true) return false;
    over = true;
    // The look ends itself at CLOSED_MS, with what it found by then: a moment more is only for the listing around it.
    const closed = await Promise.race([cancelled, known(leftWords(user, gone.signal), CLOSED_MS + 1_000)]);
    if (closed === true) return false;
    left = closed;
  } finally {
    over = true;
    // Cancelled, or through: no app's page is opened for it after this.
    gone.abort();
    clearTimeout(quiet);
    unsay?.();
  }
  const [here] = windows;
  const open = workOf(windows);
  if (open === "saved" && !left) return true;
  const by = Date.now() + ANSWER_MS;
  noteSigningOut({ user, by });
  const text = [
    open === "unsaved" && `Your last changes${here === "saved" ? " in another Alto window" : ""} aren't saved yet. If you sign out now, they're lost.`,
    open === "unknown" && `${here === "unknown" ? "An open app" : "Another Alto window"} didn't say whether your changes there are saved. If they aren't and you sign out now, they're lost. To be sure, cancel and look there first.`,
    left === "unknown" ? "Alto couldn't check this device for unsaved changes. If there are any and you sign out now, they're lost." : left?.text,
  ];
  const lost = open === "unsaved" || (left !== "unknown" && left?.kept);
  return askSure({ title: lost ? "Sign out without saving?" : "Sign out without checking?", text: text.filter(Boolean).join(" "), by, action: "Sign out", goesOn: true });
}

/**
 * This window signs out in a moment, as it was pressed in another one: the apps here go on saving till then, and the person
 * hears what goes with it while something isn't saved. Nothing stops it. `over`: it began, or was taken back. `hear`
 * hears each answer.
 */
export async function lastCall(over: () => boolean, hear: (work: Work) => void): Promise<void> {
  let unsay: (() => void) | undefined;
  for (; !over(); await new Promise((r) => setTimeout(r, 500))) {
    const work = await workHere().catch(() => "unknown" as const);
    if (over()) break;
    // Said to be unsaved, and no answer since: that still stands.
    if (work !== "unknown" || !unsay) hear(work);
    if (work === "unsaved") unsay ??= sayWhile("You're about to be signed out, and your last changes here aren't saved yet. What isn't saved by then is lost.");
    else if (work === "saved") unsay = void unsay?.();
  }
  unsay?.();
}

let leaving = false;
/**
 * Signs out, as the person pressed, once that loses no work of theirs or they said so (sure).
 * From the press on it has an end, which every tab goes by, and a tab that closes meanwhile makes it now.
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
    // Cancel takes back the end this tab's press set. One that another tab's press set is that tab's, and stands.
    if (!(await sure(user))) return void (notedHere() && noteSigningOut(undefined));
  } finally {
    window.removeEventListener("pagehide", closes);
    leaving = false;
  }
  signOut();
}
