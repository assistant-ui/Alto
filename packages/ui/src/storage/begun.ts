// A file that starts in the page (behind Alto's switch for drafts without an account):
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
// page of a draft made without an account keeps all it has for the page after it in the tab, too: the draft may have been
// deleted under it, with no word to the page, and once the person signs in Alto makes the file anew, from what was still here.
//
// Such a draft takes only so many changes a second, and may be read-only for the rest of a day: its page sends through a
// queue (Queue), so nothing done on it is lost or done out of turn. So does a page that starts a file or takes over what such a page left, even signed in; no other has one.
import { alto, CloudError, LiveWorker, type LiveFile } from "@alto-os/sdk";
import { useEffect, useRef, useState } from "react";
import { errorText } from "../text/error-text";
import type { Connection, Toast } from "../kit/toasts";
import { device, forgetAll, leaveIn, leftOf, PARTS, tab, TELL_MS, unsentKeys, useQueue, type LeftSent, type Sent } from "./begun-queue";
import { allKey, BEGUN_CHANNEL } from "./kept-names";
import { onPageBack } from "./on-page-away";

export { forgetAll, leftOf, PARTS, useQueue, type LeftSent, type Sent };

/** Whether Alto says that this file isn't made yet and starts in the page. */
export const startsHere = (file: LiveFile | undefined): file is LiveFile => !!file && !file.actor && !!file.unmade;
/**
 * The LiveWorker of such a file, made now, for a page whose browser keeps what is on it from before (a build of the app that
 * didn't know this) and whose person is signed in: that moves into it. Undefined with nobody signed in, or while it can't be made: it stays there.
 */
export const madeForKept = async (file: LiveFile, name: string): Promise<string | undefined> => (file.unmade === "account" ? await alto.liveWorkers.create(name).then((made) => made.id, () => undefined) : undefined);

/** The id of a draft made without an account, whose page keeps what it has if it is deleted under it; undefined for any other file, of which nothing is kept. */
export const draftOf = (file: LiveFile | undefined): string | undefined => (file?.guest ? file.id : undefined);

/**
 * A draft that Alto shut (a 429) or made read-only for the day is asked for again after this, and a shut one as the person
 * comes back to its page: there may be more for it before the day is over. The cloud looks no more often (GUEST_NO_MS).
 */
const REST_MS = 5 * 60_000 + 5_000;
/** What the cloud refuses a draft's page for with a 429 (guest-calls.ts DRAFT_ANSWER, and too many calls at once). */
const WAITS = new Set(["guest-day", "guest-fast", "guest-pages", "too-many"]);
/**
 * cloudTransport's options for a draft made without an account. Statewire takes a 429 for a host that is busy, and would ask on.
 * `keepCommandsOnStop` off: what had no answer as the line stopped is the queue's to send again (Queue), held against the file
 * first; from both it would go twice.
 */
function resting(worker: Pick<LiveWorker, "info">) {
  let refused = false;
  return {
    keepCommandsOnStop: false as const,
    onChange: (connection: { status: string; code?: string; message?: string }) => {
      // Over HTTP it is said again with no word of why before each new try, before `rest` looks.
      if (connection.status === "retrying" && connection.message === undefined && connection.code === undefined) return;
      refused = connection.status === "retrying" && (connection.message === "HTTP 429" || WAITS.has(connection.code ?? ""));
      // Lost for another reason since: that is to be said.
      if (!refused) dayOver = false;
    },
    rest: async () => {
      if (!refused) return;
      refused = false;
      // The file says why, and until when. Over for the day, or too much asked in a minute.
      const why = await worker.info().then(() => undefined, (e: unknown) => (e instanceof CloudError ? e : new CloudError("", "")));
      dayOver = why?.code === "guest-day";
      if (!why) return;
      const until = typeof why.details?.until === "number" ? why.details.until - Date.now() : 0;
      await new Promise<void>((done) => {
        let stop: (() => void) | undefined;
        const over = () => {
          clearTimeout(timer);
          stop?.();
          done();
        };
        const timer = setTimeout(over, (dayOver ? REST_MS : Math.min(60_000, Math.max(5_000, until))) + Math.random() * 5_000);
        if (dayOver) stop = onPageBack(over);
      });
    },
  };
}
/** This page's draft is shut for the day, which Alto says over the page. */
let dayOver = false;
/**
 * Opens LiveWorker `id`. The cloud may not be able to tell for a moment what a draft made without an account may do
 * ("try-again"), or the draft has to wait a moment ("guest-fast"): nothing is wrong with it then, so it is asked again,
 * and nothing said until that lasts. `draft`: draftOf.
 */
export async function openFile(id: string, draft: string | undefined): Promise<LiveWorker> {
  const until = Date.now() + TELL_MS;
  for (let wait = 500; ; wait = Math.min(2_000, wait * 2)) {
    try {
      return await alto.liveWorkers.open(id);
    } catch (e) {
      if (!draft || !(e instanceof CloudError) || (e.code !== "try-again" && e.code !== "guest-fast") || Date.now() + wait > until) throw e;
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
  options: { isNew: true; keepCommandsOnStop: false; headers: () => Promise<Record<string, string>>; onChange: (connection: { status: string; code?: string; message?: string }) => void };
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

type Sends = Record<string, (...args: never[]) => Promise<unknown>>;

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
 * the page. `draft`: it is, or begins as, a draft made without an account. `commands`: the file's own, which a page without a queue sends as they are.
 */
export function useBegun<S, C>({ begun, queue: { queue, refused }, connection, commands, invoke, canEdit, restore, whole, draft = false, getState, worker }: {
  begun: Begun | undefined;
  worker: Pick<LiveWorker, "info">;
  queue: ReturnType<typeof useQueue<S>>;
  connection: Connection & { status: string };
  commands: C;
  invoke: (protocol: string, method: string, params: unknown[]) => Promise<unknown>;
  canEdit: boolean;
  restore: readonly LeftSent[];
  whole: () => Sent[];
  draft?: boolean;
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
    for (const left of restore) void queue.takeOver(left).catch(() => {});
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
  const all = useRef(whole);
  all.current = whole;
  useEffect(() => {
    if (!queue) return;
    // What the pages before had is this one's now, and kept again as it goes.
    for (const key of unsentKeys(queue.file)) leaveIn(device, key, []);
    forgetAll(queue.file);
    const leave = () => {
      if (queue.over) return;
      queue.leaves = () => queue.keep();
      queue.leaves();
      if (draft) leaveIn(tab, allKey(queue.file), queue.whole ? all.current() : [], undefined, queue.began);
    };
    const hidden = () => (document.visibilityState === "hidden" ? leave() : back());
    // In sight again, or back as it was from the browser's own memory of it.
    const back = () => {
      queue.leaves = undefined;
      queue.drop();
      forgetAll(queue.file);
    };
    addEventListener("pagehide", leave);
    addEventListener("pageshow", back);
    document.addEventListener("visibilitychange", hidden);
    // Alto's erase page says so.
    const told = typeof BroadcastChannel === "function" ? new BroadcastChannel(BEGUN_CHANNEL) : undefined;
    told?.addEventListener("message", (e: MessageEvent<{ file?: unknown; over?: unknown; before?: unknown }>) => {
      if (e.data?.file !== queue.file) return;
      if (typeof e.data.before === "number") {
        forgetAll(queue.file);
        return queue.keepSince(e.data.before);
      }
      if (!e.data.over) return;
      back();
      queue.over = true;
    });
    const said = (e: MessageEvent<{ type?: unknown } | null>) => void (e.source === window.parent && e.data?.type === "alto:signing-out" && queue.signingOut());
    addEventListener("message", said);
    // Opened out of sight.
    if (document.visibilityState === "hidden") leave();
    // Alto starts the page anew for an update only once all is there.
    const stop = alto.onRestart(() => (queue.sent.length ? false : undefined));
    return () => {
      removeEventListener("pagehide", leave);
      removeEventListener("pageshow", back);
      document.removeEventListener("visibilitychange", hidden);
      told?.close();
      removeEventListener("message", said);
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
