// A sign-in that ended by itself, or was ended from elsewhere (accounts' list of sessions, an administrator): nobody pressed
// Sign out here, so nobody was asked about unsaved work and nothing on this device was cleared. The next page of Alto that
// opens in this browser does it then, as a sign-out does (sign-out.ts), in two passes. At once: the copies of what files have,
// and what was written to agents and answered. A day later the rest: what apps keep for the person alone, which may be
// something they wrote and never sent (a draft, the commands a file hasn't answered), what pages kept of files that were still to
// be made, and words to an agent that didn't go out. Their person had no chance to send them, so they wait for a day, for that
// person alone, and go then, whoever is signed in by then or nobody. Accounts answers a sign-in that ran out and one that was
// ended alike, so both are kept so.
//
// It counts as ended only on the sign-in's own answer that nobody is signed in, online, twice: again after AGAIN_MS, or on
// the next page, each a read of its own. Never when it couldn't be read. The same person read as signed in meanwhile, in any tab, takes it back;
// another person in their place makes it certain. A wrong answer costs copies that are read again, and nothing unsent.
import { UNSENT_MS } from "../../../../../packages/ui/src/storage/kept-names";
import { accountNow, loadAccount, onAccountChanged, personNow, signInReads, signOutUnderWay } from "../session";
import { signOutNoted } from "./signing-out";

/** Who was last read as signed in on this device, and when. `gone`: when nobody was first read since. */
const HERE = "alto-signed-in";
interface Here {
  user: string;
  at: number;
  gone?: number;
}
/**
 * Whose sign-in ended, and when that was certain, until what they left is cleared: once now, and once more a day later for
 * what waited. `apps`: those that didn't answer yet in this pass, after `tries`. `day`: the first pass is through.
 */
const ENDED = "alto-sign-in-ended";
interface Ended {
  user: string;
  at: number;
  tries: number;
  apps?: string[];
  day?: true;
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
  write(ENDED, { user, at: Date.now(), tries: 0 });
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
    const signedOut = here && ((pressed() ?? 0) >= here.at || signOutNoted()?.user === here.user);
    if (now.status === "signed-in") {
      const user = now.user.id;
      // Somebody else is in their place, and nobody signed out in between.
      if (here && here.user !== user && !signedOut) ended(here.user);
      // Not while they sign out: the page of the sign-out has dropped it.
      if (!signOutUnderWay() && signOutNoted()?.user !== user) write(HERE, { user, at: Date.now() });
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

let passing = false;
/**
 * Clears what whoever's sign-in ended left on this device: now the copies, and a day later the rest. Each
 * pass asks every app's erase page, and the next page asks those again that didn't answer. Not before it is read who is
 * here now: what is theirs stays.
 */
export async function forgetEnded(): Promise<void> {
  const it = read<Ended>(ENDED);
  const here = personNow();
  if (!it || passing || here === undefined) return;
  const last = Date.now() - it.at >= UNSENT_MS;
  // Through for now: the rest is due once no page would send it any more.
  if (it.day && !last) return;
  passing = true;
  try {
    // What was written to agents, once in each pass, and never that of who is here now. First only what was sent and answered.
    const words = it.apps ? undefined : import("../../agents/sessions/agent-commands").then((m) => m.forgetWords(here ?? undefined, !last)).catch(() => {});
    // What pages of their files kept of files still to be made, and the apps' notes of it: with the last pass, and theirs to keep where they are signed in again.
    const user = last && here !== it.user ? it.user : undefined;
    const [, apps] = await Promise.all([words, import("./left-in-apps").then((m) => m.forgetInApps(it.at, it.apps, user, true))]);
    // Another sign-in has ended since: it has a note of its own.
    if (read<Ended>(ENDED)?.at !== it.at) return;
    // The network went meanwhile: no try either.
    const tries = it.tries + (navigator.onLine ? 1 : 0);
    if (apps.length && tries < TRIES && Date.now() - it.at < ENDED_MS) write(ENDED, { user: it.user, at: it.at, tries, apps, ...(last && { day: true }) });
    else write(ENDED, last ? undefined : { user: it.user, at: it.at, tries: 0, day: true });
  } finally {
    passing = false;
  }
}
