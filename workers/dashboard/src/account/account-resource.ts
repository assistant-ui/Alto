// One resource of the person's Alto account at /api/cloud/<prefix> (their AI, their connections): its calls, and its
// summary, read once per page and again when asked, with listeners for each new read. Null signed out, or when the
// read failed: a failed read isn't kept, so the next ask (after RETRY_MS, so a burst of asks is one read) tries again. It
// is also tried again by itself while something listens, which hears when it works.
//
// The answer kept is one person's. As another signs in (or out) here, it goes, and whoever listens hears so and asks
// again; an answer still on its way for the person before is dropped as it comes. They hear so too once a sign-in that
// couldn't be read is. So a reader only loads and listens, and checks nobody itself.
import { DOUBT_MS } from "../../../cloud/decided";
import { accountNow, isUnread, loadAccount, onAccountChanged, personChanges, personNow } from "./session";
import { limited } from "../platform/cloud/answer-limit";
import { RefusalError, answered, answeredJson, noAnswer, type Again } from "../platform/cloud/refusal";

export const signedIn = async (): Promise<boolean> => (await loadAccount()).status === "signed-in";

const RETRY_MS = 3_000;
/** The first wait before a failed read is tried again by itself, twice as long each time it fails, up to the second. */
const AGAIN_MS = 5_000;
const AGAIN_MAX_MS = 60_000;

const made = new Set<string>();
/** Whether the code of the resource at `prefix` has loaded in this page, whoever asked for it. */
export const resourceLoaded = (prefix: string): boolean => made.has(prefix);

const DEVICE = "alto:device";
let device: string | undefined;
/**
 * This browser, to the account and the cloud alone: it orders one device's decisions by their clicks,
 * and tells a draft only it ever opened (the cloud's #blank). Whatever keeps it there is
 * named in the privacy policy, with how long, or isn't kept.
 */
export function deviceId(): string {
  try {
    device = localStorage.getItem(DEVICE) ?? device;
    if (!device) localStorage.setItem(DEVICE, (device = crypto.randomUUID()));
  } catch {
    device ??= crypto.randomUUID();
  }
  return device;
}

/** When a decision was made on this device: the click's time, and its place among this device's. */
export interface Clicked {
  at: number;
  seq: number;
}
/** A PUT of a decision made under account `as`: its age now, on this device's clock, however often it was tried. */
export const decisionPut = (path: string, body: unknown, as: string, { at, seq }: Clicked): [path: string, init: RequestInit] => [
  `${path}?${new URLSearchParams({ as, at: String(at), now: String(Date.now()), device: deviceId(), seq: String(seq) })}`,
  { method: "PUT", body: JSON.stringify(body), signal: AbortSignal.timeout(DOUBT_MS) },
];

export function accountResource<T>(prefix: string) {
  made.add(prefix);
  const send = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`/api/cloud/${prefix}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      // A form (a blob's call) names its own boundary.
      headers: init.body && !(init.body instanceof FormData) ? { "content-type": "application/json" } : undefined,
    });
  let cached: T | null | undefined;
  /** The person `cached` is of, as a count of changes: an answer asked for before the last one is not kept. */
  let turn = personChanges();
  /** The read under way, which another that isn't forced waits for too. */
  let reading: { turn: number; answer: Promise<T | null> } | undefined;
  let failedAt = 0;
  /** The last read got no answer, so another may: a refusal stands. */
  let missed = false;
  /** Somebody asked while the sign-in itself couldn't be read. */
  let unasked = false;
  let wait = AGAIN_MS;
  let again: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const planAgain = () => {
    clearTimeout(again);
    if (!missed || !listeners.size) return;
    again = setTimeout(() => {
      wait = Math.min(wait * 2, AGAIN_MAX_MS);
      void resource.load();
    }, wait);
  };
  /** Drops what was kept for somebody else, and has listeners ask again. */
  const look = () => {
    const now = personChanges();
    if (now === turn) return;
    turn = now;
    cached = undefined;
    failedAt = 0;
    missed = false;
    unasked = false;
    wait = AGAIN_MS;
    clearTimeout(again);
    listeners.forEach((fn) => fn());
  };
  onAccountChanged(() => {
    look();
    if (!unasked || isUnread(accountNow())) return;
    unasked = false;
    listeners.forEach((fn) => fn());
  });
  const read = async (force: boolean): Promise<T | null> => {
    const asked = turn;
    const body = await resource.call<T>("repeatable", "").catch((e: unknown) => {
      if (asked === turn) missed = !(e instanceof RefusalError && e.answered);
      return undefined;
    });
    look();
    // Somebody else's by now: the answer is the one for who is here.
    if (asked !== turn) return resource.load();
    // Failed: not kept, and no listener told (each would read again, and again). A forced read's old answer is
    // dropped too: it was forced because it may be stale.
    if (body === undefined) {
      failedAt = Date.now();
      if (force) cached = undefined;
      planAgain();
      return null;
    }
    missed = false;
    wait = AGAIN_MS;
    planAgain();
    cached = body;
    listeners.forEach((fn) => fn());
    return cached;
  };
  const resource = {
    /** A call there, limited unless it brings its own signal: its JSON, or a RefusalError in Alto's words. Nothing here hands out a bare fetch. */
    call: <A = unknown>(again: Again, path: string, init?: RequestInit): Promise<A> =>
      init?.signal ? answeredJson<A>(again, send(path, init)) : limited(init?.method ? "change" : "read", () => new RefusalError("unavailable", noAnswer(again)), (signal, heard) => answeredJson<A>(again, send(path, { ...init, signal }).then((res) => (heard(), res)))),
    /**
     * A change that may be sent again, then a new read. One that got no answer is done all the same where that read says
     * so (`done`): it resolves with undefined. Else it throws as call() does.
     */
    async change<A = unknown>(path: string, init: RequestInit, done: (now: T) => boolean): Promise<A | undefined> {
      const [sent] = await Promise.allSettled([resource.call<A>("repeatable", path, init)]);
      const now = await resource.load(true);
      if (sent.status === "fulfilled") return sent.value;
      const refused = sent.reason instanceof RefusalError && sent.reason.answered;
      if (refused || !now || !done(now)) throw sent.reason;
    },
    /** call(), with the ok answer's body still to read. */
    open: (again: Again, path: string, init?: RequestInit): Promise<Response> => answered(again, send(path, init)),
    onChanged(fn: () => void): () => void {
      listeners.add(fn);
      planAgain();
      return () => {
        listeners.delete(fn);
        planAgain();
      };
    },
    /** Changes the kept answer to match a write the account of `as` took, so it shows before (or without) the next read. */
    patch(as: string, fn: (t: T) => void): void {
      look();
      if (!cached || as !== personNow()) return;
      fn(cached);
      listeners.forEach((f) => f());
    },
    async load(force = false): Promise<T | null> {
      look();
      if (cached !== undefined && !force) return cached;
      const account = await loadAccount();
      // The sign-in itself out of reach: nobody's answer, so nothing kept.
      if (isUnread(account)) {
        unasked = true;
        return null;
      }
      look();
      if (account.status !== "signed-in") return (cached = null);
      if (!force && Date.now() - failedAt < RETRY_MS) return null;
      if (!force && reading?.turn === turn) return reading.answer;
      const mine = { turn, answer: read(force) };
      reading = mine;
      return mine.answer.finally(() => reading === mine && (reading = undefined));
    },
  };
  return resource;
}
