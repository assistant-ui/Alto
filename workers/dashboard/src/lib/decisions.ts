// Every decision a person makes about an app's permissions (a yes, a no, "Ask again", an AI limit) goes through here,
// so the last click wins: in one tab, across tabs, and however slow or out of reach the account is.
//
// decide() writes the decision down in the click itself, before anything is awaited, with its time, one localStorage
// key each (so two tabs never overwrite each other's). Then the tabs, one at a time (a Web Lock), take the decisions
// oldest first and keep each where it lives (permissions.ts keep: the grant outbox, or this device). So nothing is
// kept out of order, and a page closed meanwhile leaves what it wrote for the next one. A no holds from the click
// (waiting), and one that couldn't be kept is tried again; a yes or a limit that couldn't be isn't. Either way the
// failure is written on the decision itself, so it goes when the decision does, until the person was told: by the promise
// rejecting where they clicked, or with that page gone, by the next one (onUnsaved).
import type { SpendLimit } from "../../../../packages/ai/src/limits";
import { accountNow } from "../account/session";
import type { Capability } from "../runtime/permissions/permissions";

export type Decision = {
  id: string;
  /** The click's time on this device's clock, for good. */
  at: number;
  /** Its place among this device's: above any it wrote before, even where its clock was set back. */
  seq: number;
  did: string;
  cap: Capability;
  /** Who was signed in, when that was known. */
  account?: string;
  /** Why it couldn't be kept, and when it first couldn't; `told` once the person was. */
  failed?: { message: string; at: number; told?: true };
} & ({ kind: "yes"; scopes?: string[]; limit?: SpendLimit } | { kind: "no" | "ask-again" } | { kind: "limit"; limit: SpendLimit });
type NewDecision = Decision extends infer D ? (D extends Decision ? Omit<D, "id" | "at" | "seq" | "account" | "failed"> : never) : never;

/** Taking something away: it holds from the click, and wins a tie. */
export const takesAway = (d: Pick<Decision, "kind">): boolean => d.kind === "no" || d.kind === "ask-again";

const KEY = "alto:decision:";
const LAST = "alto:decision-last";

/** localStorage, the one store written at once; where it can't be (full, or refused), this page's memory. */
const memory = new Map<string, string>();
function put(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}
function drop(key: string) {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {}
}
function entries(prefix: string): [string, string][] {
  const all = new Map<string, string>();
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) all.set(key, localStorage.getItem(key) ?? "");
  } catch {}
  for (const [key, value] of memory) if (key.startsWith(prefix)) all.set(key, value);
  return [...all];
}
const get = (key: string) => entries(key).find(([k]) => k === key)?.[1];

/** Every decision written down, oldest first. */
function all(): Decision[] {
  return entries(KEY)
    .flatMap(([, value]) => {
      try {
        const d = JSON.parse(value) as Decision;
        return [{ ...d, seq: d.seq ?? d.at }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.seq - b.seq || Number(takesAway(a)) - Number(takesAway(b)));
}

/** The decisions still to be kept, oldest first: all but a yes or a limit that failed, which only waits to be told. */
export const waiting = (): Decision[] => all().filter((d) => !d.failed || takesAway(d));

type Heard = (d: Decision) => void;
const written = new Set<Heard>();
const done = new Set<Heard>();
/** A decision was written down, here or in another tab. */
export const onDecided = (fn: Heard): void => void written.add(fn);
/** One was crossed out, kept or not, whichever tab did it: the page's own part of it (what it shows, what it may ask). */
export const onDone = (fn: Heard): void => void done.add(fn);
const crossOut = (d: Decision) => {
  drop(KEY + d.id);
  done.forEach((fn) => fn(d));
};
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (!e.key?.startsWith(KEY)) return;
    if (e.newValue) written.forEach((fn) => fn(JSON.parse(e.newValue!) as Decision));
    else if (e.oldValue) done.forEach((fn) => fn(JSON.parse(e.oldValue!) as Decision));
  });

let keep: ((d: Decision) => Promise<void>) | undefined;
/** Where decisions are kept (permissions.ts). */
export function setKeeper(fn: (d: Decision) => Promise<void>): void {
  keep = fn;
}

/** The decisions this page made and waits for: it tells the person itself when one fails. */
const mine = new Set<string>();

/** Writes `decision` down now; resolves once it is kept, and rejects, for the person to read, when it can't be. */
export async function decide(decision: NewDecision): Promise<void> {
  const account = accountNow();
  const at = Date.now();
  const seq = Math.max(at, Number(get(LAST) ?? 0) + 1, (all().at(-1)?.seq ?? 0) + 1);
  const d = { ...decision, id: crypto.randomUUID(), at, seq, ...(account.status === "signed-in" && { account: account.user.id }) } as Decision;
  put(KEY + d.id, JSON.stringify(d));
  put(LAST, String(seq));
  mine.add(d.id);
  written.forEach((fn) => fn(d));
  try {
    const failed = await locked(async () => {
      await keepAll();
      const now = all().find((o) => o.id === d.id);
      if (!now?.failed) return failedInOlderTab(d.id);
      told(now);
      return now.failed.message;
    });
    if (failed !== undefined) throw new Error(failed);
  } finally {
    mine.delete(d.id);
  }
}

/** The person knows: a no goes on waiting, the rest is over. */
function told(d: Decision) {
  if (takesAway(d)) put(KEY + d.id, JSON.stringify({ ...d, failed: { ...d.failed!, told: true } }));
  else crossOut(d);
}

/** How long the page that made one has to tell the person, before another does. */
const TELL_MS = 15_000;
let tell: ((failed: (Decision | undefined)[]) => Promise<void>) | undefined;
/**
 * From here on, `fn` hears of each decision that failed with no page left to say so, once each (undefined: one an older
 * page dropped without saying which). They count as told when what it returns settles.
 */
export function onUnsaved(fn: (failed: (Decision | undefined)[]) => Promise<void>): void {
  tell = fn;
  void sweep();
}
const sweep = (): Promise<void> =>
  locked(async () => {
    if (!tell) return;
    const older = takeOlderNotes();
    const untold = all().filter((d) => d.failed && !d.failed.told && !mine.has(d.id));
    const due = untold.filter((d) => Date.now() - d.failed!.at >= TELL_MS);
    if (due.length || older) await tell([...due, ...Array<undefined>(older).fill(undefined)]);
    due.forEach(told);
    if (untold.length > due.length) setTimeout(() => void sweep(), TELL_MS);
  });

// --- What tabs and pages from Dec 22, 2026's versions wrote, before decisions were as above. Remove after Jan 22, 2027.

/** Failures had a note of their own: the message, then { d, message, at }. An older tab still writes them. */
const NOTE = "alto:decision-failed:";
function failedInOlderTab(id: string): string | undefined {
  const note = get(NOTE + id);
  if (note === undefined) return undefined;
  drop(NOTE + id);
  try {
    return (JSON.parse(note) as { message: string }).message;
  } catch {
    return note;
  }
}
/** Puts what the notes say on their decisions; how many name none (the first shape, of a decision that is gone). */
function takeOlderNotes(): number {
  let unnamed = 0;
  for (const [key, value] of entries(NOTE)) {
    const id = key.slice(NOTE.length);
    if (mine.has(id)) continue;
    drop(key);
    let note: { d?: Decision; message: string; at: number };
    try {
      note = JSON.parse(value) as typeof note;
    } catch {
      note = { message: value, at: 0 };
    }
    const still = all().find((d) => d.id === id);
    // A no that is gone from here was kept since; a yes or a limit was dropped.
    const d = still ?? (note.d && !takesAway(note.d) ? note.d : undefined);
    if (d) put(KEY + id, JSON.stringify({ ...d, failed: d.failed ?? { message: note.message, at: note.at } }));
    else if (!note.d) unnamed++;
  }
  return unnamed;
}
/** Refusals were one map, before every decision was written down. */
function takeOlderRefusals() {
  for (const [key, old] of entries("alto:refusals")) {
    try {
      for (const { answer, ...r } of Object.values(JSON.parse(old) as Record<string, { did: string; cap: Capability; answer: string; at: number; account?: string }>)) {
        const id = `${r.did} ${r.cap}`;
        put(KEY + id, JSON.stringify({ ...r, id, kind: answer === "denied" ? "no" : "ask-again" }));
      }
      drop(key);
    } catch {
      // Not ours to read: left.
    }
  }
}
takeOlderRefusals();

let queue: Promise<unknown> = Promise.resolve();
/** Runs `fn` as the one tab that reads and writes what is written down. */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request("alto-decisions", fn) as Promise<T>;
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}

/** Keeps what is written down, oldest first; at start, what a page that closed or failed left. */
export const keepDecisions = (): Promise<void> => locked(keepAll);

async function keepAll(): Promise<void> {
  takeOlderRefusals();
  const tried = new Set<string>();
  for (;;) {
    const d = waiting().find((d) => !tried.has(d.id));
    if (!d) return;
    tried.add(d.id);
    try {
      if (!keep) throw new Error("Nothing keeps decisions yet.");
      await keep(d);
    } catch (e) {
      put(KEY + d.id, JSON.stringify({ ...d, failed: d.failed ?? { message: e instanceof Error ? e.message : String(e), at: Date.now() } }));
      if (!mine.has(d.id) && !d.failed?.told) setTimeout(() => void sweep(), TELL_MS);
      continue;
    }
    // An older one still here failed to be kept: this one stands in its place, an answer in an answer's and a limit,
    // alone or with a yes, in a limit's.
    const limits = "limit" in d && d.limit !== undefined;
    for (const old of all()) if (old.did === d.did && old.cap === d.cap && old.seq < d.seq && (old.kind === "limit" ? limits : d.kind !== "limit")) crossOut(old);
    crossOut(d);
  }
}
