// An app's data, carried from a page's copy of it on its old DID's origin to that page's copy on the new DID's
// (AUI-1063). A DID decides the origin (identity.ts labelIn, labelInChain), so an app that moves to another DID
// (AltoMovedTo, AltoMovedFrom: identity.ts) runs on another origin, where what it kept is out of its reach. The
// parent asks once the move is committed (workers/dashboard/src/lib/did-moves.ts), before it switches to the new copy:
//
//   parent -> new boot page (boot.ts)   alto:carry { from, fromKey?, proof?, op? }
//   new boot page                       frames CARRY_PATH on the old origin: the parent's copy of `from`
//   old (carry-page.ts)  -> new         alto:carry-ready
//   new                  -> old         alto:carry-out { from, to, toKey?, proof?, op? }
//   old                  -> new         alto:carry-out { data? } (none when no app ever ran there),
//                                       alto:carry-refused { why }, alto:carry-busy (a page of it is open: later),
//                                       alto:carry-failed (try again)
//   new: empties itself, stores it, then checks every record, item and file is here (copy, then verify)
//   new                  -> old         alto:carry-done; old checks again that no page of it opened meanwhile
//                                       -> alto:carry-noted, or alto:carry-busy
//   new boot page -> parent             alto:carried { records, items, files }: what the old copy held, all here now
//
// Only then does the parent switch the app to the new copy. Nothing the app writes may be left behind, so the old copy
// hands its data over only while no other page of its origin is open, the app's own or a boot page (its service
// worker counts them, sw.ts alto:open-pages), both before it packs and when it is told the data is in: a page that
// opened in between fails the carry, to be tried again. Alto keeps its own tabs and windows from opening the app while
// it follows a move (the alto:did-move:<app id> lock, workers/dashboard/src/lib/did-moves.ts), so that is rare.
// The new copy has never run (the parent switches to it only after this), so it takes an exact copy: what it held from
// an earlier try goes first, and asking again brings the old copy's data as it is then. So the old copy keeps no mark
// of having handed its data over: every try gets all of it, and a try that was given up on (an answer too late, a
// parent gone) leaves nothing behind that a later one would trust. Anything that fails before the switch leaves the old
// copy as it was and the app on it; its data stays there after the switch too, until the app is removed.
//
// The sandbox trusts no page (frame-policy.md), the parent included, so each side checks the move itself:
// - The new origin takes data only for its own DID, whose document must name `from` (AltoMovedFrom or alsoKnownAs), or,
//   for a did:key, whose key must have countersigned the op (identity.ts MoveOp ack), and only from
//   the parent's copy of `from`, the origin it works out itself (labelIn, or labelInChain with the parent's key for
//   `from`), through its frame there, which only the sandbox's page answers.
// - The old origin hands it only to the parent's copy of `to`: its records must say it runs `from` for that parent, and
//   the asker's origin, as the browser reports it, must be labelIn(to, parent) or labelInChain(to, chainOf(parent,
//   toKey)), the chain naming the same parent. And the old publisher must have agreed: `proof` signed by a key it
//   recorded when it last verified `from`, or `op`, a did:key's MoveOp signed by the DID itself (identity.ts verifyMove),
//   or `from`'s document saying it moved to `to` now. A parent that names another `to` gets nothing.
import { chainOf, isChain, labelIn, labelInChain, labelOnChain, legacyChainOf, legacyLabelInChain, movedFromDidDocument, movedToFromDidDocument, parseDid, readDidDocument, verifyMove } from "../../../packages/app-bundle/src/swbn/identity";
import { BOOT_LOCK, CARRY_PATH, originLabel, withLabel } from "./config";
import { readOriginMeta } from "./store";
import { clearAppData, missingHere, packOrigin, sandboxStore, unpackOrigin, type OriginData } from "./origin-data";

/** An app's key from the parent's salt (copyKey): 43 base64url characters, like a chain. */
const isKey = isChain;

// --- The old origin's side

/** CARRY_PATH's page (carry-page.ts): answers the one origin that frames it. */
export function serveCarry(): void {
  if (window.parent === window || !originLabel(location.hostname)) return;
  let asker: string | undefined;
  let busy = false;
  addEventListener("message", (e) => {
    if (e.source !== window.parent || busy || (asker && e.origin !== asker)) return;
    asker = e.origin;
    busy = true;
    void answer(e.origin, e.data).finally(() => (busy = false));
  });
  window.parent.postMessage({ type: "alto:carry-ready" }, "*");
}

interface CarryAsk {
  type?: unknown;
  from?: unknown;
  to?: unknown;
  toKey?: unknown;
  proof?: unknown;
  /** A did:key's move (identity.ts MoveOp). */
  op?: unknown;
  /** The same app (from === to), from its copy on the legacy label to its copy on the new one (AUI-1105). */
  relabel?: unknown;
}

/** Why this origin won't hand its data to `asker` for `ask`, or undefined when it will. */
async function refusal(db: IDBDatabase, asker: string, ask: CarryAsk): Promise<string | undefined> {
  const { from, to, toKey, proof, op } = ask;
  const relabel = ask.relabel === true;
  if (typeof from !== "string" || typeof to !== "string" || (from === to) !== relabel) return "bad request";
  const meta = await readOriginMeta(db);
  const own = meta.bound ?? meta.range?.identity.id;
  if (own !== from || !meta.parent) return "this origin doesn't hold that app";
  const here = originLabel(location.hostname);
  const ownsHere = !!here && (meta.chain ? await labelOnChain(here, from, meta.chain) : here === (await labelIn(from, meta.parent).catch(() => undefined)));
  if (!ownsHere) return "this origin doesn't hold that app";
  if (relabel) {
    // Only a salted copy on the legacy tags moves (identity.ts), and only to the same page's copy on the new ones.
    if (!meta.chain || here !== (await legacyLabelInChain(from, meta.chain).catch(() => undefined))) return "this copy isn't on a legacy label";
    const label = isKey(toKey) ? await labelInChain(to, await chainOf(meta.parent, toKey)).catch(() => undefined) : undefined;
    return label && withLabel(location.origin, label) === asker ? undefined : "not this page's copy of the app";
  }
  // The same page's copy of `to`: salted when this one is, its chain from the same parent.
  const label = meta.chain
    ? isKey(toKey)
      ? await labelInChain(to, await chainOf(meta.parent, toKey)).catch(() => undefined)
      : undefined
    : await labelIn(to, meta.parent).catch(() => undefined);
  if (!label || withLabel(location.origin, label) !== asker) return "not this page's copy of the new app";
  const keys = meta.range?.identity.id === from ? meta.range.identity.keys : [];
  if (await verifyMove(from, to, { proof, op }, keys)) return undefined;
  const live = await readDidDocument(from);
  if (live.doc !== undefined && movedToFromDidDocument(live.doc, from)?.to === to) return undefined;
  return live.reached ? `${from} doesn't say it moved to ${to}` : `couldn't read ${from}'s document`;
}

/** How long this origin's service worker may take to say how many pages are open. */
const OPEN_PAGES_MS = 3_000;

/**
 * How many other pages of this origin are open (sw.ts alto:open-pages), or -1 when its service worker doesn't say. No
 * worker: none of the app's pages can be open, as only it serves them, but a boot page can (inUse).
 */
async function openPages(): Promise<number> {
  const sw = navigator.serviceWorker?.controller ?? (await navigator.serviceWorker?.getRegistration().catch(() => undefined))?.active;
  if (!sw) return 0;
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const timer = setTimeout(() => resolve(-1), OPEN_PAGES_MS);
    port1.onmessage = (e) => {
      clearTimeout(timer);
      resolve(typeof e.data === "number" ? e.data : -1);
    };
    sw.postMessage({ type: "alto:open-pages" }, [port2]);
  });
}

/**
 * Whether no app ever ran here though the sandbox has a store: one that couldn't open (its document was gone or its
 * publisher down) leaves an empty one. Only with nothing of an app's here either, so nothing is ever left behind unsaid.
 */
async function neverHeld(db: IDBDatabase): Promise<boolean> {
  const { bound, range, remote, urlBundle } = await readOriginMeta(db);
  if (bound || range || remote || urlBundle) return false;
  const { databases, local, files } = await packOrigin();
  return !databases.length && !local.length && !files.length;
}

/**
 * Whether a page of the app is open here, or a boot page about to run it, or nobody can say: what it writes would be
 * left behind. The service worker counts both; on an app's first open here there may be none yet, so a boot page says so
 * with its lock too.
 */
async function inUse(): Promise<boolean> {
  const booting = (await navigator.locks?.request(BOOT_LOCK, { ifAvailable: true }, (lock) => !lock)) ?? false;
  return booting || (await openPages()) !== 0;
}

async function answer(asker: string, raw: unknown): Promise<void> {
  const reply = (message: unknown) => window.parent.postMessage(message, asker);
  const ask = (raw ?? {}) as CarryAsk;
  if (ask.type !== "alto:carry-out" && ask.type !== "alto:carry-done") return;
  let db: IDBDatabase | undefined;
  try {
    // Before every answer, and before the store is read: a first open makes the store, then writes what it holds. A page
    // open now could write what the carry leaves behind; asked again once the data is in (carry-done), so one opened in
    // between fails this carry.
    if (await inUse()) return reply({ type: "alto:carry-busy" });
    db = await sandboxStore();
    // No app ever ran here: nothing to carry.
    if (!db || (await neverHeld(db))) return reply({ type: ask.type === "alto:carry-done" ? "alto:carry-noted" : "alto:carry-out" });
    const why = await refusal(db, asker, ask);
    if (why) return reply({ type: "alto:carry-refused", why });
    if (ask.type === "alto:carry-done") return reply({ type: "alto:carry-noted" });
    reply({ type: "alto:carry-out", data: await packOrigin() });
  } catch {
    reply({ type: "alto:carry-failed" });
  } finally {
    db?.close();
  }
}

// --- The new origin's side

/** What a carry brought: what the old copy held, now all here. */
export interface Carried {
  records: number;
  items: number;
  files: number;
}

/** Its message is a sentence of its own: App info puts "Not moved yet:" or "Not yet:" before it. */
export class CarryError extends Error {
  constructor(
    message: string,
    readonly code: "carry-refused" | "carry-failed" | "carry-busy",
  ) {
    super(message);
  }
}

/** How long the old origin's page may take to load, then to hand over everything, then to note it. */
const READY_MS = 15_000;
const DATA_MS = 120_000;
const NOTED_MS = 30_000;

/**
 * Carries the parent's copy of `from` to this origin, the parent's copy of `to` (its key `toKey` when salted, the
 * parent's key for `from` as `fromKey`): the protocol at the top. Throws CarryError: "carry-refused" when either side
 * won't (the parent should stop asking), "carry-busy" while a page of the old copy is open, "carry-failed" for anything
 * else worth another try.
 */
export async function carryIn(parent: string, to: string, toKey: string | undefined, ask: { from?: unknown; fromKey?: unknown; proof?: unknown; op?: unknown; relabel?: unknown }): Promise<Carried> {
  const { from, fromKey, proof, op } = ask;
  const relabel = ask.relabel === true;
  let label: string;
  if (relabel) {
    // The same app, from the parent's copy on the legacy tags (identity.ts): its key there is fromKey.
    if (from !== to || !isKey(fromKey) || !toKey) throw new CarryError("A relabel carries the same app's salted copy: send its legacy key.", "carry-refused");
    label = await legacyLabelInChain(from, await legacyChainOf(parent, fromKey));
  } else {
    if (typeof from !== "string" || from === to) throw new CarryError("Name the app's old DID.", "carry-refused");
    if (!!toKey !== isKey(fromKey)) throw new CarryError("A salted copy carries only from a salted copy: send the old DID's key.", "carry-refused");
    if (parseDid(to)?.method === "key") {
      if (!(await verifyMove(from, to, { op }, []))) throw new CarryError(`${to}'s key didn't sign that it moved from ${from}.`, "carry-refused");
    } else {
      const own = await readDidDocument(to);
      if (!own.reached) throw new CarryError(`Couldn't read ${to}'s document.`, "carry-failed");
      if (!movedFromDidDocument(own.doc, to).includes(from)) throw new CarryError(`${to}'s document doesn't say it moved from ${from}.`, "carry-refused");
    }
    label = isKey(fromKey) ? await labelInChain(from, await chainOf(parent, fromKey)) : await labelIn(from, parent);
  }
  const old = withLabel(location.origin, label);
  if (!old) throw new CarryError("This origin isn't an app's.", "carry-refused");
  return new Promise<Carried>((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    let finished = false;
    let carried: Carried = { records: 0, items: 0, files: 0 };
    let timer = setTimeout(() => finish(new CarryError("The app's old copy didn't answer.", "carry-failed")), READY_MS);
    const finish = (error?: CarryError) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      removeEventListener("messageerror", onUnreadable);
      frame.remove();
      if (error) reject(error);
      else resolve(carried);
    };
    const post = (type: string) => frame.contentWindow?.postMessage({ type, from, to, ...(isKey(toKey) ? { toKey } : {}), ...(op && typeof op === "object" ? { op } : {}), ...(typeof proof === "string" ? { proof } : {}), ...(relabel ? { relabel } : {}) }, old);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow || e.origin !== old) return;
      const d = e.data as { type?: unknown; data?: OriginData; why?: unknown } | null;
      if (d?.type === "alto:carry-ready") {
        clearTimeout(timer);
        timer = setTimeout(() => finish(new CarryError("The app's old copy took too long to hand its data over.", "carry-failed")), DATA_MS);
        post("alto:carry-out");
      } else if (d?.type === "alto:carry-out") {
        if (!d.data) return finish();
        const data = d.data;
        carried = {
          records: data.databases.reduce((n, db) => n + db.stores.reduce((m, s) => m + s.keys.length, 0), 0),
          items: data.local.length,
          files: data.files.length,
        };
        clearAppData()
          .then(() => unpackOrigin(data))
          .then(() => missingHere(data))
          .then(
            (missing) => {
              const lost = missing.records + missing.items + missing.files;
              if (lost) return finish(new CarryError(`${lost} of the app's records didn't come over: its old copy keeps them.`, "carry-failed"));
              // All of it is here: the old copy checks no page of it opened meanwhile. No answer is a failure, and
              // harmless: the next try brings all of it again.
              clearTimeout(timer);
              timer = setTimeout(() => finish(new CarryError("The app's old copy didn't confirm the carry.", "carry-failed")), NOTED_MS);
              post("alto:carry-done");
            },
            () => finish(new CarryError("Couldn't store the app's data here.", "carry-failed")),
          );
      } else if (d?.type === "alto:carry-noted") {
        finish();
      } else if (d?.type === "alto:carry-busy") {
        finish(new CarryError("The app is still open in a tab or window.", "carry-busy"));
      } else if (d?.type === "alto:carry-refused") {
        finish(new CarryError(`The app's old copy refused: ${typeof d.why === "string" ? d.why : "no reason"}.`, "carry-refused"));
      } else if (d?.type === "alto:carry-failed") {
        finish(new CarryError("The app's old copy couldn't read its data.", "carry-failed"));
      }
    };
    // What the old copy sent holds something only its origin can (a handle on a file the person picked).
    const onUnreadable = (e: MessageEvent) => {
      if (e.source === frame.contentWindow && e.origin === old) finish(new CarryError("The app keeps something that can't leave its old copy, such as access to a file on this computer.", "carry-failed"));
    };
    addEventListener("message", onMessage);
    addEventListener("messageerror", onUnreadable);
    frame.src = `${old}${CARRY_PATH}`;
    document.body.append(frame);
  });
}
