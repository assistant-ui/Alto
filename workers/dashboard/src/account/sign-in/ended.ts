// A sign-in that ended by itself, or was ended from elsewhere (accounts' list of sessions, an administrator): nobody pressed
// Sign out here, so nobody was asked about unsaved work and nothing on this device was cleared. The next page of Alto that
// opens in this browser does it then, as a sign-out does (sign-out.ts), in two passes. At once: the copies of what files have,
// and what was written to agents and answered. A day later the rest: what apps keep for the person alone, which may be
// something they wrote and never sent (a draft, the commands a file hasn't answered), what pages kept of files that were still to
// be made, and words to an agent that didn't go out. Their person had no chance to send them, so they wait for a day, for that
// person alone, and go then, whoever is signed in by then or nobody. Accounts answers a sign-in that ran out and one that was
// ended alike, so both are kept so.
//
// A page with work that isn't saved stays open and waits for its person (keep-open.ts, for UNSENT_MS at most), and may keep
// something here meanwhile. That is of the sign-in that ended, too, and goes once it is a day old: what is there counts as
// somebody's since only from when somebody was signed in again (`since`). So the last pass comes again each day until then.
//
// It counts as ended only on the sign-in's own answer that nobody is signed in, online, twice: again after AGAIN_MS, or on
// the next page, each a read of its own. Never when it couldn't be read. The same person read as signed in meanwhile, in any tab, takes it back;
// another person in their place makes it certain. A wrong answer costs copies that are read again, and nothing unsent.
import { UNSENT_MS } from "../../../../../packages/ui/src/storage/kept-names";
import { accountNow, loadAccount, onAccountChanged, personNow, signInReads, signOutUnderWay } from "../session";
import { signingOutFor } from "./signing-out";

/** Who was last read as signed in on this device, and when. `gone`: when nobody was first read since. */
const HERE = "alto-signed-in";
interface Here {
  user: string;
  at: number;
  gone?: number;
}
/**
 * Whose sign-in ended, and when that was certain, until what they left is cleared: once now, and once more a day later for
 * what waited. `day`: the first pass is through. `apps`: those that didn't answer yet, after `tries`, in the first pass, or
 * with `day` in the last, which is due at `next`. `since`: when somebody was first read as signed in after it, null while nobody
 * was; a note from before that was noted says nothing. Each person has a note of their own, under ENDED and who they are; one from before that is under ENDED alone.
 */
const ENDED = "alto-sign-in-ended";
interface Ended {
  user: string;
  at: number;
  tries: number;
  apps?: string[];
  day?: true;
  next?: number;
  since?: number | null;
}
const AGAIN_MS = 30_000;
/** As a sign-out's (sign-out.ts LEFT_TRIES, LEFT_MS): each pass. */
const TRIES = 10;
const ENDED_MS = 30 * 24 * 3600_000;

const read = <T extends { user: string; at: number }>(key: string): T | undefined => {
  try {
    const it = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<T> | null;
    return typeof it?.user === "string" && typeof it.at === "number" ? (it as T) : undefined;
  } catch {
    return undefined;
  }
};
const write = (key: string, it: Here | Ended | undefined): void => {
  try {
    if (it) localStorage.setItem(key, JSON.stringify(it));
    else localStorage.removeItem(key);
  } catch {
    // Storage off: then the apps keep nothing here either.
  }
};

/** Somebody pressed Sign out: that clears all of it, with a note of its own. */
export const forgetHere = (): void => write(HERE, undefined);

/** `user`'s sign-in ended: noted, and cleared from now on. */
function ended(user: string): void {
  write(`${ENDED} ${user}`, { user, at: Date.now(), tries: 0, since: null });
  write(HERE, undefined);
  void forgetEnded().catch(() => {});
}

let again: ReturnType<typeof setTimeout> | undefined;
/** As a page starts, and as long as it is open: notes who is signed in, and when their sign-in has ended without a sign-out. `pressed`: when Sign out was last pressed here, while its note is there. */
export function watchEnded(pressed: () => number | undefined): void {
  let seen = -1;
  const look = () => {
    // Only a read counts: the account also changes without one.
    if (signInReads() === seen) return;
    seen = signInReads();
    clearTimeout(again);
    const now = accountNow();
    const here = read<Here>(HERE);
    const signedOut = here && ((pressed() ?? 0) >= here.at || signingOutFor(here.user));
    if (now.status === "signed-in") {
      const user = now.user.id;
      // Somebody else is in their place, and nobody signed out in between.
      if (here && here.user !== user && !signedOut) ended(here.user);
      for (const [key, it] of notes()) if (it.since === null) write(key, { ...it, since: Date.now() });
      // Not while they sign out: the page of the sign-out has dropped it.
      if (!signOutUnderWay() && !signingOutFor(user)) write(HERE, { user, at: Date.now() });
      return;
    }
    // Only its own answer, and only with a network: a page that answers in Alto's place (a hotel's) is no sign-out.
    if (now.status !== "signed-out" || !navigator.onLine || !here) return;
    if (signedOut) return forgetHere();
    const gone = here.gone ?? Date.now();
    if (here.gone === undefined) write(HERE, { ...here, gone });
    // Read so before this page began, or long enough ago: this is the second time.
    const left = gone < performance.timeOrigin ? 0 : gone + AGAIN_MS - Date.now();
    if (here.gone !== undefined && left <= 0) return ended(here.user);
    again = setTimeout(() => void loadAccount(true), Math.max(left, 0) || AGAIN_MS);
  };
  look();
  onAccountChanged(look);
}

/** Of every person whose sign-in ended here, by its key. One from a time later than now was noted while the clock was wrong: it is from now. */
const notes = (): [key: string, it: Ended][] => {
  try {
    return Object.keys(localStorage).flatMap((key) => {
      const it = key === ENDED || key.startsWith(`${ENDED} `) ? read<Ended>(key) : undefined;
      if (it && it.at > Date.now()) write(key, Object.assign(it, { at: Date.now() }));
      return it ? [[key, it] as [string, Ended]] : [];
    });
  } catch {
    return [];
  }
};
/** Their day is over: no page would send what waited for them any more. */
const isOver = (it: Ended) => Date.now() - it.at >= UNSENT_MS;
const isDue = (it: Ended) => Date.now() >= (it.next ?? it.at + UNSENT_MS);

/** Who is here now, or was until a moment ago (HERE): what is theirs stays. */
const here = () => [personNow(), read<Here>(HERE)?.user].filter((user) => typeof user === "string");
/**
 * Whose unsent work stays on this device while somebody is signed in or nobody is: that of who is here, and that of
 * everybody whose sign-in ended by itself, for their day. Nobody else gets to see it, so whoever signs in meanwhile takes
 * none of it away: as somebody else signs in, only what is of nobody here goes (main.tsx). Once their day is over forgetEnded
 * clears it. A pressed sign-out asks nobody: it clears at once, everybody's (sign-out.ts).
 */
export const whoseUnsentStays = (): string[] => [...here(), ...notes().flatMap(([, it]) => (isOver(it) ? [] : [it.user]))];

let passing = false;
/**
 * Clears what those whose sign-in ended left on this device: now the copies, and a day later the rest, each by their own
 * day. Each pass asks every app's erase page, and the next page asks those again that didn't answer.
 */
export async function forgetEnded(): Promise<void> {
  if (passing) return;
  passing = true;
  try {
    // Once each, and somebody else's that ends meanwhile too.
    const asked = new Set<string>();
    const next = () => notes().find(([key, it]) => (!it.day || isDue(it)) && !asked.has(key));
    for (let it = next(); it; it = next()) {
      asked.add(it[0]);
      // One that fails keeps none of the others from theirs: the next page tries it again.
      await pass(...it).catch(() => {});
    }
  } finally {
    passing = false;
  }
}

/** One pass for one of them. Not before it is read who is here now. */
async function pass(key: string, it: Ended): Promise<void> {
  if (personNow() === undefined) return;
  const last = isDue(it);
  // The last pass begins anew, whatever the first one didn't reach.
  const { apps: only, tries: before } = last === !!it.day ? it : { apps: undefined, tries: 0 };
  const { forgetUnsent } = await import("./left-in-apps");
  const { words, missed } = last ? forgetUnsent("day", whoseUnsentStays(), it.since ?? (it.since === null && !here().length ? Date.now() : it.at), only) : forgetUnsent("ended", here(), it.at, only);
  const [apps] = await Promise.all([missed, words]);
  // Their sign-in has ended again since: that is noted in its place.
  const noted = read<Ended>(key);
  if (noted?.at !== it.at) return;
  const { since } = noted;
  const same = { user: it.user, at: it.at, ...(since !== undefined && { since }) };
  // The network went meanwhile: no try either.
  const tries = before + (navigator.onLine ? 1 : 0);
  const now = Date.now();
  if (apps.length && tries < TRIES && now - it.at < ENDED_MS) return write(key, { ...same, tries, apps, ...(last && { day: true, next: it.next }) });
  // A page that waited for them has gone by then, a day after somebody was here at the latest, and what it kept last is a day old.
  const through = last && (since === undefined || (since !== null && now - since >= 2 * UNSENT_MS) || now - it.at >= ENDED_MS);
  write(key, through ? undefined : { ...same, tries: 0, day: true, ...(last && { next: now + UNSENT_MS }) });
}
