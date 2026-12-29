// A file that starts in the page (behind Alto's switch for drafts without an account, workers/dashboard/src/lib/guest.ts):
// nothing is made for looking at it. Its page draws what it starts with, and the first change has Alto make the file,
// while the page goes on. It is the file's own live page from the first draw: its transport (cloudTransport) stays
// unconnected until that change (Statewire's isNew), holds every change made meanwhile, and connects once the file is there
// (`headers`, which each connect waits on). So nothing drawn while the file is being made is lost, and nothing on the
// page starts over when it is.
//
//   const [begun] = useState(() => beginning(file, "Canvas"));
//   cloudTransport(begun.worker, begun.options)       useStatewire({ transport, initialState: what it starts with })
//
// Another window that shows the same file hears of it on a channel of the app's own (BroadcastChannel), and goes over to
// it. A page that goes before the file has its changes keeps them in this browser for the next that opens it (leftOf). The
// page of a draft made without an account that lost the line to it keeps all it has for the page after it in the tab: it may
// have been deleted under it, and once the person signs in Alto makes the file anew, from what was still here.
//
// Such a draft takes only so many changes a second, and may be read-only for the rest of a day: its page sends through a
// queue (Queue), so nothing done on it is lost or done out of turn. No other file's page has one.
import { alto, CloudError, LiveWorker, type LiveFile } from "@alto-os/sdk";
import { useEffect, useRef, useState } from "react";
import { brokeOver, carriedOut, errorText, refusedAs } from "../error-text";
import { shownInside } from "../here";
import type { Connection, Toast } from "../kit/toasts";
import { since, type Thing, type Things } from "../since";
import { BEGUN_CHANNEL, UNSENT, unsentKey } from "./kept-names";

type Unmade = { unmade?: true | "account" };
/** Whether Alto says that this file isn't made yet and starts in the page. In no SDK type. */
export const startsHere = (file: LiveFile | undefined): file is LiveFile => !!file && !file.actor && !!(file as Unmade).unmade;
/**
 * The LiveWorker of such a file, made now, for a page whose browser keeps what is on it from before (a build of the app that
 * didn't know this) and whose person is signed in: that moves into it. Undefined with nobody signed in, or while it can't be made: it stays there.
 */
export const madeForKept = async (file: LiveFile, name: string): Promise<string | undefined> => ((file as Unmade).unmade === "account" ? await alto.liveWorkers.create(name).then((made) => made.id, () => undefined) : undefined);

/** The id of a draft made without an account, whose page keeps what it has if it is deleted under it; undefined for any other file, of which nothing is kept. In no SDK type. */
export const draftOf = (file: LiveFile | undefined): string | undefined => ((file as { guest?: true } | undefined)?.guest ? file!.id : undefined);

/** One command of a page's to its file. */
export interface Sent {
  method: string;
  params: unknown[];
}
/** What a page left of a file as it went, and when. */
interface Left {
  at: number;
  sent: Sent[];
  /** The things they change, as they were before (since.ts). Not there: null. */
  before?: [string, Thing | null][];
}
/**
 * Where a page keeps, as it goes, what its file doesn't have. The commands the file hasn't taken stay in this browser until
 * somebody opens the file again, however the page went (a request it makes as it goes may be dropped): each page's own, since
 * two may go. What would make all that was on a draft whose line was lost, as it may have been deleted, stays in the tab
 * alone, for the way to a sign-in and back.
 */
const allKey = (file: string) => `left:${file}`;
/** As long as a draft made without an account is kept that nobody opens. */
const KEPT_MS = 24 * 3600_000;
const leftIn = (storage: () => Storage, key: string): Left | undefined => {
  try {
    const kept = JSON.parse(storage().getItem(key) ?? "null") as Left | null;
    return kept && Array.isArray(kept.sent) && Date.now() - kept.at < KEPT_MS ? kept : undefined;
  } catch {
    return undefined;
  }
};
/** False when it isn't kept: too much for the storage, or that is off. */
const leaveIn = (storage: () => Storage, key: string, sent: readonly Sent[], before: ReadonlyMap<string, Thing | undefined> = new Map()): boolean => {
  try {
    if (sent.length) storage().setItem(key, JSON.stringify({ at: Date.now(), sent: [...sent], before: [...before].map(([id, thing]) => [id, thing ?? null]) } satisfies Left));
    else storage().removeItem(key);
    return true;
  } catch {
    return false;
  }
};
// Reading either throws where storage is blocked.
const device = () => localStorage;
const tab = () => sessionStorage;
/** The keys of what the pages of `file` left in this browser. What pages of other files left too long ago goes. */
const unsentKeys = (file: string): string[] => {
  try {
    const all = Object.keys(localStorage).filter((key) => key.startsWith(UNSENT));
    for (const key of all) if (!leftIn(device, key)) localStorage.removeItem(key);
    return all.filter((key) => key.startsWith(unsentKey(file)));
  } catch {
    return [];
  }
};
const unsentOf = (file: string): Left[] =>
  unsentKeys(file)
    .flatMap((key) => leftIn(device, key) ?? [])
    .sort((a, b) => a.at - b.at);
// Whichever file this page is of.
unsentKeys("");
/** What a page before this one had of `file` that the file doesn't, the first to go first. `anew`: the file isn't made (again), so all that was on it counts. */
export const leftOf = (file: string, anew = false): Sent[] => {
  // Nothing is done on a page only shown inside another, so it neither sends nor takes what another left.
  if (shownInside()) return [];
  const unsent = unsentOf(file).flatMap((left) => left.sent);
  return unsent.length || !anew ? unsent : (leftIn(tab, allKey(file))?.sent ?? []);
};

/**
 * A draft that Alto shut (a 429) or made read-only for the day is asked for again after this, and a shut one as the person
 * comes back to its page: there may be more for it before the day is over. The cloud looks no more often (GUEST_NO_MS).
 */
const REST_MS = 5 * 60_000 + 5_000;
/**
 * cloudTransport's options for a draft made without an account. Statewire takes a 429 for a host that is busy, and would ask on.
 * `keepCommandsOnStop` off: what had no answer as the line stopped is the queue's to send again (Queue), held against the file
 * first; from both it would go twice.
 */
function resting(worker: Pick<LiveWorker, "info">) {
  let refused = false;
  return {
    keepCommandsOnStop: false as const,
    onChange: (connection: { status: string; message?: string }) => {
      // Said again without a message before each new try, before `rest` looks.
      if (connection.status === "retrying" && connection.message === undefined) return;
      refused = connection.status === "retrying" && connection.message === "HTTP 429";
      // Lost for another reason since: that is to be said.
      if (!refused) dayOver = false;
    },
    rest: async () => {
      if (!refused) return;
      refused = false;
      // Statewire says no more than 429: the file says why. Over for the day, or too much asked in a minute.
      const why = await worker.info().then(() => undefined, (e: unknown) => (e instanceof CloudError ? e : new CloudError("", "")));
      dayOver = why?.code === "guest-day";
      if (!why) return;
      const until = typeof why.details?.until === "number" ? why.details.until - Date.now() : 0;
      await new Promise<void>((done) => {
        const over = () => {
          if (document.visibilityState !== "visible") return;
          clearTimeout(timer);
          removeEventListener("focus", over);
          document.removeEventListener("visibilitychange", over);
          done();
        };
        const timer = setTimeout(done, (dayOver ? REST_MS : Math.min(60_000, Math.max(5_000, until))) + Math.random() * 5_000);
        if (!dayOver) return;
        addEventListener("focus", over);
        document.addEventListener("visibilitychange", over);
      });
    },
  };
}
/** This page's draft is shut for the day, which Alto says over the page. */
let dayOver = false;
/**
 * Opens LiveWorker `id`. The cloud may not be able to tell for a moment what a draft made without an account may do
 * ("try-again"): nothing is wrong with it then, so it is asked again, and nothing said until that lasts. `draft`: draftOf.
 */
export async function openFile(id: string, draft: string | undefined): Promise<LiveWorker> {
  const until = Date.now() + TELL_MS;
  for (let wait = 500; ; wait = Math.min(2_000, wait * 2)) {
    try {
      return await alto.liveWorkers.open(id);
    } catch (e) {
      if (!draft || !(e instanceof CloudError) || e.code !== "try-again" || Date.now() + wait > until) throw e;
      // Not all pages at once: whoever can't tell may have too much to do.
      await new Promise((done) => setTimeout(done, wait * (0.5 + Math.random())));
    }
  }
}
/** cloudTransport's options (as `resting` has them) for a draft that is made already; undefined for any other file. `file`: draftOf. */
export function draftOptions(file: string | undefined, worker: Pick<LiveWorker, "info">): Pick<Begun["options"], "headers" | "onChange" | "keepCommandsOnStop"> | undefined {
  if (!file) return undefined;
  const { rest, ...options } = resting(worker);
  return { ...options, headers: async () => (await rest(), {}) };
}

export interface Begun {
  /** The file, whose id and address are the real ones once it is made. */
  worker: LiveWorker;
  /** cloudTransport's. */
  options: { isNew: true; keepCommandsOnStop: false; headers: () => Promise<Record<string, string>>; onChange: (connection: { status: string; message?: string }) => void };
  made(): boolean;
  /** Calls `fn` once the file is there, or when it couldn't be made. */
  on(fn: () => void): () => void;
  /** It couldn't be made so far: "refused" for a reason Alto says over the page (a limit of drafts without an account), or "failed". */
  problem(): "refused" | "failed" | undefined;
}

/** The file `file` with nothing behind it yet, of the class `name`. */
export function beginning(file: LiveFile, name: string): Begun {
  const worker = Object.assign(new LiveWorker(`cloud-${name}-begun`), { roles: ["owner" as const] });
  const { rest, ...options } = resting(worker);
  let made = false;
  let problem: "refused" | "failed" | undefined;
  let making: Promise<void> | undefined;
  const listeners = new Set<() => void>();
  const tell = () => listeners.forEach((fn) => fn());
  const others = typeof BroadcastChannel === "function" ? new BroadcastChannel(BEGUN_CHANNEL) : undefined;
  const is = (id: string) => {
    if (made) return;
    made = true;
    problem = undefined;
    Object.assign(worker, { id, path: new LiveWorker(id).path });
    tell();
  };
  if (others) others.onmessage = (e: MessageEvent<{ file?: unknown; id?: unknown }>) => e.data?.file === file.id && typeof e.data.id === "string" && is(e.data.id);
  const make = async () => {
    try {
      const { id } = await alto.liveWorkers.create(name);
      if (made) return;
      is(id);
      others?.postMessage({ file: file.id, id });
    } catch (e) {
      // Another window made it meanwhile.
      if (made) return;
      problem = e instanceof CloudError && e.code.startsWith("guest-") ? "refused" : "failed";
      tell();
      // Statewire waits, longer each time, and asks again.
      throw e;
    }
  };
  return {
    worker,
    made: () => made,
    problem: () => problem,
    on: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    options: {
      isNew: true,
      ...options,
      headers: async () => {
        await rest();
        if (!made) await (making ??= make().finally(() => (making = undefined)));
        return {};
      },
    },
  };
}

/** The most parts of one command that go at once: a draft made without an account takes only so many changes a second. */
export const PARTS = 100;
/** A command it can't take yet goes again after this; one it has no room for, or takes from its new owner alone, after that. */
const AGAIN_MS = 1_500;
const READ_ONLY_MS = 60_000;
/** For the file's newest to be here, before what waits is held against it once more. */
const HOLD_MS = 300;
/** What a file refuses as somebody else was there first. */
const CHANGED = new Set(["not-found", "no-room", "changed"]);
/** Until this long the person isn't told: most waits are over sooner. */
const TELL_MS = 10_000;

type Sends = Record<string, (...args: never[]) => Promise<unknown>>;
/** `apply`: as the page's optimistic fold does. It and the file take a command twice. */
interface QueueOf<S> extends Things<S> {
  /** A command in parts, each small enough to go at once (PARTS). */
  parts: (sent: Sent) => Sent[];
  /** The same changes in fewer commands, where that can be. */
  fewer?: (sent: Sent[]) => Sent[];
  /** Whether the file left some of a command undone, by its answer: words there was no room for, a thing somebody else wrote in since. */
  undone?: (sent: Sent, answer: unknown) => boolean;
  /** For a command that makes room, `before` as it is to be once this one went before it; undefined for any other command. */
  past: (sent: Sent, before: Sent[]) => Sent[] | undefined;
}

/**
 * What the page did to a draft made without an account that the file hasn't said yes to, in order: it is on the page all the
 * while (useStatewire's `materialize`), and goes to the file one after the other, each once the one before it is there. One
 * that the file can't take yet, or not while the draft is read-only for the day or full, or whose answer was lost, stays
 * first, and goes again; what makes room goes past it. So nothing that was done is dropped without a word, or done out of turn. Any other file's page sends as it always did.
 */
class Queue<S> {
  sent: Sent[];
  /** Counts the changes to it: useStatewire's `materializeKey`. */
  turn = 0;
  /** Since when the first one waits. */
  waits?: number;
  /** The draft has no room for the first one. */
  full = false;
  /** This browser has no room for what waits: it would go with the page. */
  unkept = false;
  /** The draft is another account's now, or was deleted by the person: nothing more of it is kept here. */
  over = false;
  /** Tells this page's part of what is kept from another's. */
  readonly page = Math.random().toString(36).slice(2);
  /** The page is going, or out of sight, where a phone may end it without a word: keeps what the queue has, again after each change to it (words that were still being typed, or a command the file took). */
  leaves?: () => void;
  private busy = false;
  private paused?: ReturnType<typeof setTimeout>;
  private ready = false;
  /** The things that what waits changes: before it, and as the file has them now. */
  private before = new Map<string, Thing | undefined>();
  private now?: Map<string, Thing>;
  /** Others may have changed the file since the first one was made: it was kept by a page before, the line was gone, or it had to wait. */
  private gap = false;
  /** Commands made in such a second comparison, which get no third. */
  private held = new WeakSet<Sent>();
  private heldNext = false;
  private getState: () => S | undefined = () => undefined;
  private askRole: () => void = () => {};
  private invoke: (method: string, params: unknown[]) => Promise<unknown> = () => Promise.reject(new Error("The page isn't there yet."));
  constructor(
    readonly file: string,
    readonly of: QueueOf<S>,
    readonly changed: () => void,
    readonly refused: (e: unknown) => void,
  ) {
    this.sent = [];
    for (const { before } of unsentOf(file)) for (const [id, thing] of before ?? []) if (!this.before.has(id)) this.before.set(id, thing ?? undefined);
    this.gap = this.before.size > 0;
  }
  readonly materialize = (draft: S) => {
    if (this.before.size) this.now = new Map(this.of.things(draft).flatMap((thing) => (this.before.has(thing.id) ? [[thing.id, JSON.parse(JSON.stringify(thing)) as Thing]] : [])));
    for (const sent of this.sent) this.of.apply(draft, sent);
  };
  private get key() {
    return `${unsentKey(this.file)}${this.page}`;
  }
  /** Keeps what waits for the page after this one. */
  keep() {
    if (!this.over) this.unkept = !leaveIn(device, this.key, this.sent, this.before);
  }
  drop() {
    leaveIn(device, this.key, []);
  }
  /** Tries now whether that will do, as nothing can be said once the page goes. While it is in sight the page has it itself. */
  private keeps() {
    if (this.leaves) return;
    this.keep();
    this.drop();
  }
  private tell() {
    this.turn++;
    this.leaves?.();
    this.changed();
  }
  /** `ready`: the person may write to it, and its line isn't stopped. */
  wire(invoke: Queue<S>["invoke"], ready: boolean, getState: () => S | undefined, askRole: () => void) {
    this.invoke = invoke;
    this.askRole = askRole;
    this.getState = getState;
    const again = ready && !this.ready;
    this.ready = ready;
    if (!again) return;
    this.gap ||= this.sent.length > 0;
    this.unpause();
    void this.next();
  }
  private unpause() {
    clearTimeout(this.paused);
    this.paused = undefined;
  }
  private pause(ms: number) {
    this.paused = setTimeout(() => {
      this.paused = undefined;
      void this.next();
    }, ms);
  }
  /** Answers with the file's answer when the command goes at once; else that it is in the queue, which is on the page and kept. */
  send(method: string, params: unknown[]): Promise<unknown> {
    const parts = this.of.parts({ method, params });
    const first = !this.sent.length;
    const ids = parts.flatMap((part) => this.of.touches(part)).filter((id) => !this.before.has(id));
    if (ids.length) {
      const state = this.getState();
      const there = new Map(state ? this.of.things(state).map((thing) => [thing.id, thing]) : []);
      for (const id of ids) {
        const thing = there.get(id);
        this.before.set(id, thing);
        // Nothing here waits for it, so that is how the file has it.
        if (thing) this.now?.set(id, thing);
      }
    }
    this.sent.push(...parts);
    // Room may come of it, and what waits for room is tried again.
    if (this.full && this.of.past(parts[0]!, [])) this.unpause();
    this.tell();
    // Whoever sent it alone hears of a refusal; of one from the queue the page says so.
    return this.next(first && parts.length === 1) ?? Promise.resolve(undefined);
  }
  private next(direct = false): Promise<unknown> | undefined {
    if (this.busy || this.paused || !this.ready || !this.sent.length) return undefined;
    if (this.gap && this.now) {
      this.gap = false;
      const { sent, lost } = since(this.of, this.sent, this.before, this.now);
      this.sent = sent.flatMap((one) => this.of.parts(one));
      if (this.heldNext) for (const one of this.sent) this.held.add(one);
      this.heldNext = false;
      this.before = new Map(this.sent.flatMap((one) => this.of.touches(one)).map((id) => [id, this.now!.get(id)]));
      this.tell();
      if (lost) this.refused(new Error("Somebody else changed the same things since, so some of your last changes aren't there."));
      if (!this.sent.length) return void (this.waits = undefined);
    }
    if (this.sent.length > 1 && this.of.fewer) this.sent = this.of.fewer(this.sent);
    if (this.full) {
      const at = this.sent.findIndex((sent) => this.of.past(sent, []));
      if (at > 0) this.sent = [this.sent[at]!, ...this.of.past(this.sent[at]!, this.sent.slice(0, at))!, ...this.sent.slice(at + 1)];
    }
    const sent = this.sent[0]!;
    this.busy = true;
    return this.invoke(sent.method, sent.params).then(
      (answer) => {
        if (!direct && this.of.undone?.(sent, answer) && this.holdAgain(sent)) return undefined;
        this.done();
        return answer;
      },
      (e: unknown) => {
        const why = refusedAs(e);
        this.busy = false;
        // Not now ("unavailable": the file can't write a command down yet, workers/cloud/runtime.ts), or its answer was lost: soon
        // again. No room, or read-only for the rest of the day: once there is some or the person may write again (wire), and now
        // and then, as this page may not have heard of it.
        this.full = brokeOver(e);
        // The line came back as a reader's, and carries no role: the file's answer does, to this page and to Alto.
        if (why === "forbidden") this.askRole();
        if (this.full || why === "forbidden") this.pause(READ_ONLY_MS);
        else if (why === "unavailable" || why === "guest-fast" || carriedOut(e) !== undefined) this.pause(AGAIN_MS);
        else if (!direct && CHANGED.has(why ?? "") && this.holdAgain(sent)) return undefined;
        else {
          this.done();
          if (direct) throw e;
          this.refused(e);
          return undefined;
        }
        this.waits ??= Date.now();
        this.gap = true;
        this.keeps();
        this.tell();
        setTimeout(this.changed, TELL_MS);
        return undefined;
      },
    );
  }
  /** Somebody else changed the same between the comparison and this command: held against the file once more, which keeps the words of both. */
  private holdAgain(sent: Sent): boolean {
    if (this.held.has(sent)) return false;
    this.busy = false;
    this.gap = true;
    this.pause(HOLD_MS);
    this.heldNext = true;
    return true;
  }
  /** The file has this one: what waits after it starts from there. */
  private went(one: Sent) {
    const ids = this.of.touches(one);
    const waits = new Set(this.sent.flatMap((sent) => this.of.touches(sent)));
    const still = ids.filter((id) => waits.has(id));
    if (still.length) {
      const board = this.of.state(structuredClone(still.flatMap((id) => this.before.get(id) ?? [])));
      this.of.apply(board, structuredClone(one));
      const there = new Map(this.of.things(board).map((thing) => [thing.id, structuredClone(thing)]));
      for (const id of still) this.before.set(id, there.get(id));
    }
    for (const id of ids) if (!waits.has(id)) this.before.delete(id);
  }
  private done() {
    this.busy = false;
    this.full = false;
    const [went, ...rest] = this.sent;
    this.sent = rest;
    this.went(went!);
    if (!this.sent.length) this.waits = undefined;
    this.tell();
    this.next();
  }
}
/** The queue of a draft made without an account, for useStatewire's `materialize` and `materializeKey`; undefined for any other file. `file`: draftOf. */
export function useQueue<S>(file: string | undefined, of: QueueOf<S>): { queue?: Queue<S>; refused?: unknown } {
  const [, draw] = useState(0);
  const [refused, setRefused] = useState<unknown>();
  const [queue] = useState(() => (file && !shownInside() ? new Queue<S>(file, of, () => draw((n) => n + 1), setRefused) : undefined));
  return { queue, refused };
}

/** Whether `on` has been true for TELL_MS without a break. */
function useLasting(on: boolean): boolean {
  const [lasts, setLasts] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setLasts(true), TELL_MS);
    return () => {
      clearTimeout(timer);
      setLasts(false);
    };
  }, [on]);
  return on && lasts;
}

/** A file's page connects, or not. */
const HERE: Connection = { reconnect: () => {}, degraded: false };
const [NOTE, SAID] = [3, 4];

/**
 * How the page of a file sends, and what it says of it. `begun`: the file isn't made before the first change to it.
 * `restore`: what the page before this one had, which goes first (leftOf). `whole`: the commands that make all that is on
 * the page. `commands`: the file's own, which any file but a draft made without an account takes as they are.
 */
export function useBegun<S, C>({ begun, queue: { queue, refused }, connection, commands, invoke, canEdit, restore, whole, getState, worker }: {
  begun: Begun | undefined;
  worker: Pick<LiveWorker, "info">;
  queue: ReturnType<typeof useQueue<S>>;
  connection: Connection & { status: string };
  commands: C;
  invoke: (protocol: string, method: string, params: unknown[]) => Promise<unknown>;
  canEdit: boolean;
  restore: readonly Sent[];
  whole: () => Sent[];
  getState: () => S | undefined;
}): { send: C; connection: Connection; note?: Toast; onCloseNote: (id: number) => void } {
  const [, heard] = useState(0);
  const [closed, setClosed] = useState(false);
  /** Since when what waits did, as the person closed that note: it is back with the next that waits so long. */
  const [closedWait, setClosedWait] = useState<number>();
  const [closedRefusal, setClosedRefusal] = useState<unknown>();
  const connected = connection.status === "connected";
  /** The file was reached: from here on its page is a live file's as any other. */
  const [arrived, setArrived] = useState(!begun);
  const [send] = useState(() => queue && (new Proxy({}, { get: (_, method) => (...params: unknown[]) => queue.send(String(method), params) }) as Sends as C));
  useEffect(() => queue?.wire((method, params) => invoke("default", method, params), canEdit && (connected || (!arrived && connection.status !== "stopped")), getState, () => void worker.info().catch(() => {})));
  useEffect(() => {
    if (!queue || !restore.length) return;
    for (const { method, params } of restore) void queue.send(method, params).catch(() => {});
    // Once, as the page starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!begun) return;
    const { reconnect } = connection;
    return begun.on(() => {
      heard((n) => n + 1);
      // Made by another window: this one goes over to it, though nothing was changed here.
      if (begun.made() && !queue?.sent.length) reconnect();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [begun]);
  useEffect(() => {
    if (connected) setArrived(true);
  }, [connected]);
  // Read-only: may it be written to again? Its connection comes back by itself then, as its owner's, but carries no role: asked each time it does.
  const reads = !!queue && arrived && !canEdit;
  useEffect(() => {
    if (!reads || !connected) return;
    void worker.info().catch(() => {});
    const timer = setInterval(() => document.visibilityState === "visible" && void worker.info().catch(() => {}), REST_MS);
    return () => clearInterval(timer);
  }, [reads, worker, connected]);
  // The cloud may not be able to tell for a moment what a draft may do: nothing is wrong then, and nothing is said.
  const failing = begun?.problem() === "failed" && !begun.made();
  const lasting = useLasting(!!queue && (failing || (connection.degraded && connection.status === "retrying")));
  const now = useRef({ whole, lost: false });
  now.current = { whole, lost: arrived && connection.degraded };
  useEffect(() => {
    if (!queue) return;
    // What the pages before had is this one's now, and kept again as it goes.
    for (const key of unsentKeys(queue.file)) leaveIn(device, key, []);
    leaveIn(tab, allKey(queue.file), []);
    const leave = () => {
      if (queue.over) return;
      queue.leaves = () => queue.keep();
      queue.leaves();
      if (now.current.lost) leaveIn(tab, allKey(queue.file), now.current.whole());
    };
    const hidden = () => (document.visibilityState === "hidden" ? leave() : back());
    // In sight again, or back as it was from the browser's own memory of it.
    const back = () => {
      queue.leaves = undefined;
      queue.drop();
      leaveIn(tab, allKey(queue.file), []);
    };
    addEventListener("pagehide", leave);
    addEventListener("pageshow", back);
    document.addEventListener("visibilitychange", hidden);
    // Alto's erase page says so (workers/sandbox/src/erase-page.ts).
    const told = typeof BroadcastChannel === "function" ? new BroadcastChannel(BEGUN_CHANNEL) : undefined;
    told?.addEventListener("message", (e: MessageEvent<{ file?: unknown; over?: unknown }>) => {
      if (e.data?.file !== queue.file || !e.data.over) return;
      back();
      queue.over = true;
    });
    // Opened out of sight.
    if (document.visibilityState === "hidden") leave();
    // Alto starts the page anew for an update only once all is there.
    const stop = alto.onRestart(() => (queue.sent.length ? false : undefined));
    return () => {
      removeEventListener("pagehide", leave);
      removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", hidden);
      told?.close();
      stop();
    };
  }, [queue]);
  const onCloseNote = (id: number) => (id === NOTE ? (setClosed(true), setClosedWait(queue?.waits)) : id === SAID && setClosedRefusal(refused));
  const said = refused !== undefined && refused !== closedRefusal ? { id: SAID, problem: true, text: errorText(refused) } : undefined;
  if (!queue || !send) return { send: commands, connection, onCloseNote };
  if (begun && !arrived && !begun.made()) {
    return {
      send,
      connection: HERE,
      onCloseNote,
      // A refusal is Alto's to say, over the page, as the way on is to sign in.
      ...(failing && lasting && !closed ? { note: { id: NOTE, problem: true, text: "Not saved yet. Keep this page open.", detail: "Alto keeps trying." } } : said && { note: said }),
    };
  }
  const waits = queue.waits !== undefined && queue.waits !== closedWait && (queue.unkept || Date.now() - queue.waits >= TELL_MS) && !connection.degraded;
  return {
    send,
    // Shut for the day, which Alto says over the page.
    connection: connection.status === "retrying" && (!lasting || dayOver) ? HERE : connection,
    onCloseNote,
    ...(said ? { note: said } : queue.full && queue.waits !== closedWait ? { note: { id: NOTE, problem: true, text: "This draft is full. Sign in for more room.", detail: "Your last changes aren't saved. Keep this page open, or delete something." } } : waits ? { note: { id: NOTE, busy: canEdit && !queue.unkept, problem: !canEdit || queue.unkept, text: canEdit && !queue.unkept ? "Saving your last changes. Keep this page open." : "Your last changes aren't saved. Keep this page open." } } : {}),
  };
}
