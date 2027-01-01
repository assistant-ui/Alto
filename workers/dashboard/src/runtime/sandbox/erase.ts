import { getApp, updateApp } from "../../apps/records/store";
import { replaced, sameInstall, type InstalledApp } from "../../apps/records/model";
import { hiddenBootFrame } from "../../../../../packages/shell/src/sandbox-frame";
import { forgetKept } from "../../platform/storage/kept";
import { bootTarget, eraseTarget, formerOriginsOf } from "./origins";
import { ERASE_PATH } from "../../../../sandbox/src/config";
import { sandboxOrigin } from "./origin";
import { sendAway } from "./leave-frame";

/** Each app's frames launch() runs in this page, by app id. */
const appFrames = new Map<string, Set<HTMLIFrameElement>>();

export function trackFrame(id: string, iframe: HTMLIFrameElement): () => void {
  const mine = appFrames.get(id) ?? new Set<HTMLIFrameElement>();
  appFrames.set(id, mine.add(iframe));
  return () => {
    mine.delete(iframe);
    if (!mine.size && appFrames.get(id) === mine) appFrames.delete(id);
  };
}

/** Ends the app's running frames in this page: each goes to about:blank, so its pagehide runs and nothing writes after. */
async function stopFrames(appId: string): Promise<void> {
  await Promise.all(
    [...(appFrames.get(appId) ?? [])].map(
      (iframe) =>
        new Promise<void>((done) => {
          const timer = setTimeout(done, 2000);
          iframe.addEventListener("load", () => (clearTimeout(timer), done()), { once: true });
          sendAway(iframe);
        }),
    ),
  );
}

/**
 * Erases what an app's origin stores (its local data and the sandbox's copy
 * of the bundle), in a hidden boot page. For deleting a local live file that is the
 * app's only live file here, of any kind. Its frames open in this page stop first, so a running app can't
 * write its data back after the erase. Resolves once the sandbox says it is done.
 */
async function eraseOrigin(app: Pick<InstalledApp, "id" | "key" | "runsOn" | "remote" | "bundleId">, mark?: (step: EraseMark) => void): Promise<void> {
  mark?.("stop");
  await stopFrames(app.id);
  // The origin the app runs on now, with the salt it was opened with: the sandbox erases only this Alto's copy of the
  // app it names. On its erase page, not its boot page: the service worker never
  // answers that page, so a copy whose worker or boot page is broken still goes.
  const { url, key } = await eraseTarget(app, ERASE_PATH);
  await eraseAt(url, app.bundleId, key, mark);
}

/** Erases this Alto's copy of the app `id` on the erase page at `url`, with its copy key `key` when salted. */
async function eraseAt(url: string, id: string, key: string | undefined, mark?: (step: EraseMark) => void): Promise<void> {
  // Its companion origin may take 10 s, the origin itself 15 s more.
  // Its error keeps the frame's code ("no-sandbox": no answer in time; else the sandbox's refusal), for the remove's
  // report, and with no answer, the step the page last said it was on ("load": it never started erasing). `begun`: it had
  // started, so some of the data may be gone.
  let step = "load";
  const onOther = (data: Record<string, unknown>) => {
    if (data.type === "alto:erase-step" && (data.step === "others" || data.step === "origin")) mark?.((step = data.step));
  };
  mark?.("load");
  await hiddenBootFrame(url, (post) => post({ type: "alto:erase", id, ...(key ? { key } : {}) }), ["alto:erased"], { timeoutMs: 60_000, inView: true, onOther }).done.catch(
    (e: unknown) => {
      const begun = step !== "load";
      throw Object.assign(e as Error, { begun, ...((e as { code?: unknown }).code === "no-sandbox" ? { step } : {}) });
    },
  );
}

/** Set while copies of the app to try (InstalledApp.tried) may have left something: changed only under triedLock. */
const TRIED = "alto:tried:";
/** Held, shared, by every window that runs a copy to try of the app, and whole while its origin is erased. */
const triedLock = (did: string) => `alto:try:${did}`;

/** A copy of the app to try runs till `over`: marked once no window erases its origin, which waits for it from then on. `open`: it may start. Settles once it is over. */
const runTried = (did: string, over: AbortSignal, open: () => void): Promise<void> =>
  navigator.locks.request(triedLock(did), { mode: "shared" }, async () => {
    if (over.aborted) return open();
    try {
      localStorage.setItem(TRIED + did, "1");
    } catch {
      // No room for it: this window erases all the same as the copy closes. Only after a crash would something stay.
    }
    const ended = new Promise<void>((end) => over.addEventListener("abort", () => end(), { once: true }));
    open();
    await ended;
    // Its frame goes right after: what it writes as it does is erased too.
    await new Promise((gone) => setTimeout(gone, 300));
  });

/** Erases all that copies of the app to try kept on this device, with their origin, unless one runs in some window: the last one to close does it. `ran`: one did in this window, marked or not. */
const eraseTried = (did: string, ran = false): Promise<void> =>
  navigator.locks.request(triedLock(did), { ifAvailable: true }, async (alone) => {
    if (!alone || (!ran && localStorage.getItem(TRIED + did) === null)) return;
    const { url, key } = await bootTarget({ id: did, key: "", bundleId: did, remote: undefined, tried: true }, ERASE_PATH);
    await eraseAt(url, did, key);
    localStorage.removeItem(TRIED + did);
  });

/** What copies left whose window went without closing them, as in a crash. */
export async function sweepTried(): Promise<void> {
  for (const key of Object.keys(localStorage)) if (key.startsWith(TRIED)) await eraseTried(key.slice(TRIED.length)).catch(() => {});
}

/** The copies closed in this window, till what they kept is gone. */
const closing = new Map<string, Promise<unknown>>();

/** Before a copy of the app to try opens, on an origin with nothing in it. At `over` it closes, and what it kept goes. */
export async function beginTry(did: string, over: AbortSignal): Promise<void> {
  await closing.get(did);
  await eraseTried(did).catch(() => {});
  await new Promise<void>((open) => {
    const gone = runTried(did, over, open).then(() => eraseTried(did, true)).catch(() => {});
    over.addEventListener("abort", () => closing.set(did, gone), { once: true });
    void gone.then(() => closing.get(did) === gone && closing.delete(did));
  });
}

/** Erase pages asked at once, whoever asks: each is a site of its own to load, beside the page the person sees. */
const AT_ONCE = 3;
let asking = 0;
const waiting: (() => void)[] = [];
/**
 * `ask`, once fewer than AT_ONCE are under way: the time an erase page has to answer starts as its frame does, not in the
 * line. `gone`: nobody waits for it any more; one still in line then leaves it and rejects, with no page opened.
 */
async function inTurn<T>(ask: () => Promise<T>, gone?: AbortSignal): Promise<T> {
  gone?.throwIfAborted();
  if (asking >= AT_ONCE) {
    await new Promise<void>((go, leave) => {
      waiting.push(go);
      gone?.addEventListener("abort", () => {
        const at = waiting.indexOf(go);
        if (at < 0) return;
        waiting.splice(at, 1);
        leave(gone.reason);
      }, { once: true });
    });
  } else asking++;
  try {
    return await ask();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else asking--;
  }
}

/**
 * Has the erase page of `app` remove some of what its origin keeps, as `what` says, and nothing else. `named`: only a page
 * whose alto:ready says that it takes this (`takes`); another is sent nothing, and it rejects.
 */
async function eraseSome(app: Parameters<typeof eraseTarget>[0], what: { type: `alto:erase-${string}`; [key: string]: string | number }, named = false): Promise<{ kept?: unknown }> {
  const { url, key } = await eraseTarget(app, ERASE_PATH);
  return inTurn(() => {
    const { origin } = new URL(url);
    let takes = !named;
    // Before the frame's own listener, which sends as it hears the same message.
    const hear = (e: MessageEvent<{ type?: unknown; takes?: unknown } | null>) => {
      if (e.origin === origin && e.data?.type === "alto:ready") takes = !named || (Array.isArray(e.data.takes) && e.data.takes.includes(what.type));
    };
    window.addEventListener("message", hear);
    const frame = hiddenBootFrame(url, (post) => (takes ? post({ ...what, id: app.bundleId, ...(key ? { key } : {}) }) : frame.cancel()), ["alto:erased"], { timeoutMs: 5_000 });
    return frame.done.finally(() => window.removeEventListener("message", hear));
  });
}

/** Erases what pages of the live file `file` of `app` keep on this device that its file doesn't have (alto-ui/begun). */
export const eraseUnsent = async (app: Parameters<typeof eraseTarget>[0], file: string): Promise<void> => void (await eraseSome(app, { type: "alto:erase-unsent", file }));

/**
 * The same, but only what they kept until `before`: somebody signed out then. Answers whether something newer is there and
 * stays; a page open on it goes by that time too. Rejects where the erase page doesn't say that it knows this: an older one would erase all of it.
 */
export const eraseUnsentUntil = async (app: Parameters<typeof eraseTarget>[0], file: string, before: number): Promise<boolean> => (await eraseSome(app, { type: "alto:erase-unsent-until", file, before }, true)).kept === true;

/**
 * Which of the live files `files` of `app` have something kept on this device by a page that their file doesn't have
 * (alto-ui/begun): asked of the app's erase page, with no app opened and nothing removed. Undefined where it doesn't say
 * (a sandbox from before it could, no network, no answer in time): not known, which is not none. `gone`: nobody waits for
 * the answer any more; where its page isn't opened yet it won't be.
 */
export async function unsentKept(app: Parameters<typeof eraseTarget>[0], files: readonly string[], gone?: AbortSignal): Promise<string[] | undefined> {
  if (!files.length) return [];
  const said = await eraseTarget(app, ERASE_PATH)
    .then(({ url, key }) => inTurn(() => hiddenBootFrame(url, (post) => post({ type: "alto:unsent", id: app.bundleId, files: [...files], ...(key ? { key } : {}) }), ["alto:unsent-kept"], { timeoutMs: 3_000 }).done, gone))
    .catch(() => undefined);
  return Array.isArray(said?.files) ? said.files.filter((f): f is string => typeof f === "string" && files.includes(f)) : undefined;
}

/** Erases what pages of `app` kept on this device for a person alone (alto-ui/own-kept), up to `before`, when they signed out. */
export const eraseOwn = (app: Parameters<typeof eraseTarget>[0], before: number): Promise<unknown> => eraseSome(app, { type: "alto:erase-own", before });

/**
 * As their sign-in ended that nobody asked to end, at `before`: the copies of what files have go, and of the rest only what
 * is a day old, as it may be something they wrote and never sent (the erase page's alto:erase-ended). What was written after
 * `since`, when somebody was signed in again, stays. Rejects where the
 * erase page doesn't say that it knows this: an older one would erase all of it.
 */
export const eraseEnded = (app: Parameters<typeof eraseTarget>[0], before: number, since = before): Promise<unknown> => eraseSome(app, { type: "alto:erase-ended", before, since }, true);

/** The apps with a page open in this window, by id. */
export const openFrames = (): ReadonlyMap<string, ReadonlySet<HTMLIFrameElement>> => appFrames;

/**
 * Where an erase is, for its timing: stopping the app's frames and finding its origin, the erase page
 * loading, its old and companion origins going, the origin itself, then what the shell kept for it.
 */
export type EraseMark = "stop" | "load" | "others" | "origin" | "kept";

/**
 * Erases an app origin's data, and forgets what the sandbox held and what the shell kept for it, for a removal.
 * `mark`: called as each step starts.
 */
export async function eraseAppData(given: Pick<InstalledApp, "id" | "name" | "install" | "key" | "runsOn" | "remote" | "bundleId" | "movedFrom" | "formerOrigins" | "moving">, mark?: (step: EraseMark) => void): Promise<void> {
  // A move of it under way ends first, and none starts meanwhile: it would copy what is being erased.
  const { moveLock } = await import("../../apps/moves/did-moves");
  if (!navigator.locks) return eraseAll(given, mark);
  return navigator.locks.request(moveLock(given.id), { mode: "shared" }, () => eraseAll(given, mark));
}

async function eraseAll(given: Parameters<typeof eraseAppData>[0], mark?: (step: EraseMark) => void): Promise<void> {
  // As stored now: a relabel or a DID move in another tab may have changed where it runs since `given` was read.
  const now = await getApp(given.id);
  if (now && !sameInstall(now, given)) throw replaced(given.name);
  const app = now ?? given;
  // The copies it left behind (formerOriginsOf: a relabel, a DID move), which kept the data they carried over:
  // found before anything is erased.
  const former = await formerOriginsOf(app);
  await eraseOrigin(app, mark);
  try {
    await Promise.all(former.map((o) => eraseAt(`${sandboxOrigin(o.runsOn)}${ERASE_PATH}`, o.bundleId, o.key)));
    mark?.("kept");
    await forgetKept(app.id);
    await updateApp(app.id, { sandbox: undefined });
  } catch (e) {
    throw Object.assign(e as Error, { begun: true });
  }
}
