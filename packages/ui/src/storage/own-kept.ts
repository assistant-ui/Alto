// What an app keeps in this browser for one person (alto-ui/kept), as what they said to its assistant: whoever uses the
// browser after them never gets it. It is under who they are to the app, by the app's token: the host that says so and
// their id there. Signed out it is under nobody, who is somebody of their own.
//
// It is a cache, no place for a history: Safari empties it at every quit, and what was last written a month ago goes, read or
// not (kept.ts).
//
// The shell says each change of the account while the page is open, and what is kept follows (workers/dashboard/src/account/session.ts
// onSignIn):
//   alto:signing-out  theirs goes, from the device and the page. What is written until the next word is only in the page.
//   alto:signed-in    somebody is there: they are asked for again, and get what the page has. Also after a sign-out that led
//                     nowhere. Until the answer, a signed-out page keeps its drafts under nobody. Ask Alto treats the
//                     person as unknown until it hears either way. For another person than before, Alto starts the page again.
//   alto:signed-out   it is nobody's from now on. Where nobody signed out, and only the sign-in ended, it stays theirs.
// An app that isn't open as they sign out has Alto erase it, by the names below (workers/sandbox/src/erase-page.ts eraseOwn).
// The time that Alto notes there is asked at each write, whatever the page has heard (signed-out.ts).
// Where that didn't reach it, and where a sign-in only ended, it stays on the device, where no page shows it to anybody
// else: as the app opens, what is here of anybody else of that host goes, and nobody's once somebody is there.
//
// Nothing waits for it: an app draws with what `kept` answers, and hears once it is known who it is (Follow). Until then what
// it keeps is only in the page, for as long as that is there. And nothing is written over that the page hasn't seen: what
// the person had there from before waits until the page has dropped its own, and then comes back.
import { backend, CloudError } from "@alto-os/sdk";
import { change, forget, keep, keysOf, kept } from "./kept";
import { NOBODY, OWN } from "./kept-names";
import { untilSignOut } from "./on-page-away";
import { followSignOut } from "./signed-out";

export type Own = {
  /** Aborted as the person signs out, even for work that outlives its field. */
  readonly left: AbortSignal;
  /** What is kept under a key, for the page to show: once read, the page shows no other, so the next `keep` writes over it, as whoever it is now. */
  kept<T>(key: string): T | undefined;
  /**
   * Keeps what `to` makes of what is there, as one more in a list, as alto-ui/kept's `change`: a list that other windows add
   * to is never kept whole. It isn't shown by that: after a sign-out, a page that still shows theirs keeps nothing for nobody.
   */
  change<T>(key: string, to: (was: T | undefined, there: T | undefined) => T | undefined, now?: "now", alone?: () => T | undefined): void;
  /** As alto-ui/kept's. */
  keep(key: string, value: unknown, now?: "now"): void;
  /** All there is under a key: what `kept` answers, then what waits for that to be dropped. Nothing changes by it, and the page doesn't show it by that. */
  every<T>(key: string): T[];
  /** Who it is, for what an app keeps elsewhere: their host and their id there, or "nobody". Undefined until it is known: as the page opens, while they sign out, and from a sign-in on. */
  who(): string | undefined;
  /** The keys that start with `prefix` and have something of theirs, without it: from before too, once it is known who it is. */
  keys(prefix: string): string[];
};
/** How an app follows, with what it shows. `kept` answers for whoever it is by then. */
export type Follow = {
  /** The person signed out: what the page shows of theirs is to go. */
  left(): void;
  /**
   * It is known who it is, or it is somebody's else than before: the page shows what `kept` answers now. That is what the
   * page has, else what they had from before. An app that can join the two keeps that here: a list with `change`, joined
   * with its `there`, which is what is kept as it is written, and never with `before`, which could bring back what another
   * window dropped since. `before`: what they had under a key, to show. `now`: what the page has, by its key. An app that keeps what it read somewhere, not what the person wrote, reads
   * it again here, each time after a `left`: nobody comes first, and then whoever signs in, the same person too.
   */
  known(before: <T>(key: string) => T | undefined, now: ReadonlyMap<string, unknown>): void;
  /** Somebody signs in to a page that is nobody's, or it was nobody after all: `who` answers otherwise, and nothing that is kept changed. */
  asked?(): void;
};

/** Before the key, in a person's place: what waits until the page has dropped what it has under that key, as a list. */
const LATER = "later ";
/** From before it was kept by person: nobody knows whose it is, so nobody gets it. None is left after January 27, 2027 (kept.ts KEEP_DAYS). */
const OLD = /^((pages|registry|baseline)\.chat\.|(text|links|visit|blueprints:ask|bakeoff:new-run|codestorage:edit):|unsent$)/;
/** How long after a token that failed the next is asked for: twice as long each time, up to the second. */
const AGAIN_MS = [1000, 30_000] as const;

function open() {
  followSignOut();
  forget((key) => OLD.test(key));
  /** Where it is kept: a person's place or nobody's. None while they sign out, or while it isn't known who it is. */
  let at: string | undefined;
  /** Somebody signed in to a page that is nobody's, and it isn't known yet who. */
  let coming = false;
  /** What the page has that is kept nowhere: all of it without a place, and what is `held`. */
  let here = new Map<string, unknown>();
  /** The keys the page has read or kept something under, ever, and those since it is kept where it is now: it knows what is there. */
  const touched = new Set<string>();
  const seen = new Set<string>();
  /**
   * The keys the person had something under as they signed out, and where. Until the page has dropped or read one again it
   * may still show theirs, and what it keeps there may be more of the same: that is never nobody's.
   */
  const held = new Set<string>();
  let heldAt: string | undefined;
  const following = new Set<Follow>();
  /** The keys that an app joins, while it hears. */
  let joining: Set<string> | undefined;

  const later = (key: string) => kept<unknown[]>(at + LATER + key) ?? [];
  const wait = (key: string, values: unknown[]) => keep(at + LATER + key, values.length ? values : undefined);
  const own: Own = {
    get left() { return untilSignOut(); },
    who: () => (coming ? undefined : at?.slice(OWN.length).trim()),
    kept: <T>(key: string) => {
      touched.add(key);
      if (held.delete(key)) here.delete(key);
      if (!at) return here.get(key) as T | undefined;
      seen.add(key);
      const value = kept<T>(at + key);
      if (value !== undefined) return value;
      const [next, ...rest] = later(key);
      if (next === undefined) return undefined;
      wait(key, rest);
      keep(at + key, next);
      return next as T;
    },
    keep: (key, value, now) => {
      touched.add(key);
      if (value === undefined) held.delete(key);
      if (!at || held.has(key)) return void here.set(key, value);
      joining?.add(key);
      const had = joining || seen.has(key) ? undefined : kept<unknown>(at + key);
      if (had !== undefined) {
        if (value === undefined) return;
        if (JSON.stringify(had) !== JSON.stringify(value)) wait(key, [had, ...later(key)]);
      }
      seen.add(key);
      keep(at + key, value, now);
    },
    change: <T>(key: string, to: (was: T | undefined, there: T | undefined) => T | undefined, now?: "now", alone?: () => T | undefined) => {
      if (!at || held.has(key)) return own.keep(key, to(here.get(key) as T | undefined, here.get(key) as T | undefined), now);
      touched.add(key);
      joining?.add(key);
      // What is there goes along in it.
      seen.add(key);
      change(at + key, to, now, alone);
    },
    every: <T>(key: string) => [here.get(key), ...(at ? [kept<unknown>(at + key), ...later(key)] : [])].filter((value) => value !== undefined) as T[],
    keys: (prefix) => {
      const has = [...here].flatMap(([key, value]) => (value !== undefined && key.startsWith(prefix) ? [key.slice(prefix.length)] : []));
      if (at) has.push(...keysOf(at + prefix), ...keysOf(at + LATER + prefix));
      return [...new Set(has)];
    },
  };

  /** It is kept at `place` from now on, with what the page has from where it was before. */
  const settle = (place: string) => {
    const asked = coming;
    coming = false;
    if (place === at) return asked ? following.forEach((app) => app.asked?.()) : undefined;
    const has = [...(at ? [...touched].map((key) => [key, kept<unknown>(at + key)] as const) : []), ...here];
    const now = new Map(has.filter(([key, value]) => value !== undefined && (place === heldAt || !held.has(key))));
    for (const key of now.keys()) held.delete(key);
    here = new Map([...here].filter(([key]) => held.has(key)));
    at = place;
    seen.clear();
    const had = new Map([...now.keys()].map((key) => [key, kept<unknown>(place + key)]));
    for (const [key, value] of now) own.keep(key, value);
    joining = new Set();
    for (const app of following) app.known(<T>(key: string) => (now.has(key) ? had.get(key) : kept(place + key)) as T | undefined, now);
    for (const key of joining) if (had.get(key) !== undefined && JSON.stringify(had.get(key)) !== JSON.stringify(now.get(key))) wait(key, later(key).slice(1));
    joining = undefined;
  };
  /** Counts what the shell said: an answer asked for before is of another time. */
  let turn = 0;
  const ask = async (wait: number = AGAIN_MS[0]) => {
    const now = turn;
    try {
      const { token } = await backend.token();
      if (now !== turn) return;
      const { iss, sub } = JSON.parse(atob(token.split(".")[1]!.replaceAll("-", "+").replaceAll("_", "/"))) as { iss: string; sub: string };
      const theirs = `${OWN}${iss} ${sub} `;
      settle(theirs);
      forget((key) => key.startsWith(NOBODY) || (key.startsWith(`${OWN}${iss} `) && !key.startsWith(theirs)));
    } catch (e) {
      if (now !== turn) return;
      if (e instanceof CloudError && e.status === 401) return settle(NOBODY);
      // With these Alto has asked the person to sign in there, and would each time.
      if (e instanceof CloudError && (e.code === "login_required" || e.code === "consent_required")) return;
      setTimeout(() => now === turn && void ask(Math.min(wait * 2, AGAIN_MS[1])), wait);
    }
  };
  addEventListener("message", (e: MessageEvent<{ type?: unknown } | null>) => {
    if (e.source !== window.parent) return;
    const said = e.data?.type;
    if (said !== "alto:signing-out" && said !== "alto:signed-in" && said !== "alto:signed-out") return;
    if (said === "alto:signing-out") {
      turn++;
      coming = false;
      for (const key of touched) if ((at ? kept(at + key) : here.get(key)) !== undefined) held.add(key);
      heldAt = at;
      at = undefined;
      here.clear();
      forget((key) => key.startsWith(OWN) && !key.startsWith(NOBODY));
      for (const app of following) app.left();
    } else if (!at || at === NOBODY) {
      turn++;
      if (said === "alto:signed-in") {
        coming = at === NOBODY;
        following.forEach((app) => app.asked?.());
        void ask();
      } else settle(NOBODY);
    }
  });
  void ask();
  return { own, following };
}

let opened: ReturnType<typeof open> | undefined;
/** The person's own, at once. A page is one person's: Alto starts it again for another. */
export function ownKept(app: Follow): Own {
  opened ??= open();
  opened.following.add(app);
  return opened.own;
}
