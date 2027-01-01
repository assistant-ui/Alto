// An app that moved to another DID for good: its files and builds here stay under the DID they were made with, and the
// newer DID reaches them, as in the cloud (workers/cloud/identity/did/did-alias.ts). Alto's list says which moves are
// committed, and the kit's committedMove checks the old publisher's proof against the old DID's keys. A move taken once is
// kept (store.ts moves) and needs no network again. Until this host knows, the newer DID waits: taken for an app of its
// own, it would get files here beside the old ones. Where it has files of its own already, the two stay apart.
import { checkedGet, type Lookup } from "./egress.ts";
import { readCapped } from "./http.ts";
import { DeployError, buildFloorFromDidDocument, committedMove, fetchDidDocument, keysFromDidDocument, labelForId, parseDid, releaseLess, releaseOf, signedBundleId, updateFeedsFromDidDocument } from "./kit.ts";
import type { BuildRow, Store } from "./store.ts";
import { releaseLabel } from "../../app-bundle/src/swbn/release.ts";

/** committedMove's own default. */
const MOVES_URL = "https://alto-os.com/api/cloud/did-moves";
const LIST_BYTES = 1024 * 1024;
const LIST_MS = 5_000;
/** How old the list may be for a call by an app this host doesn't know, and for the round of updates. */
const CALL_AGE_MS = 60_000;
const ROUND_AGE_MS = 60 * 60_000;
/** How soon a list that couldn't be read is asked for again. */
const FAILED_AGE_MS = 10_000;
/** The most moves of one app followed at once, as the cloud does. */
const MOST_MOVES = 16;

export type Moves = ReturnType<typeof createMoves>;

export function createMoves(o: { store: Store; lookup: Lookup; now: () => number; log: (line: string) => void }) {
  const { store } = o;
  /** Why each app waits, said once until it changes. */
  const said = new Map<string, string>();
  let last: { at: number; failed: boolean; text: Promise<string> } | undefined;

  const get = (url: string, signal?: AbortSignal | null) => checkedGet(new URL(url), o.lookup, { signal: signal ?? AbortSignal.timeout(LIST_MS) });

  /** The list as read at most `age` ago. Throws when it can't be read: that says nothing of any move. */
  function list(age: number): Promise<string> {
    if (!last || o.now() - last.at >= (last.failed ? FAILED_AGE_MS : age)) {
      const read = { at: o.now(), failed: false, text: readList(MOVES_URL) };
      read.text.catch(() => (read.failed = true));
      last = read;
    }
    return last.text;
  }
  async function readList(url: string): Promise<string> {
    const res = await get(url);
    const text = res.status === 200 ? await readCapped(res, LIST_BYTES) : undefined;
    if (text === undefined) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Alto's list of moved apps couldn't be read (${res.status}).`);
    }
    return text;
  }

  const askDocument = (did: string) => fetchDidDocument(new URL(`https://did.invalid/__alto/did?id=${encodeURIComponent(did)}`), (href, init) => get(href, init?.signal));
  async function didDocument(did: string): Promise<unknown> {
    const res = await askDocument(did);
    if (!res.ok) throw new Error(`the DID document of ${did} couldn't be read (${res.status}).`);
    return res.json();
  }

  /** Takes the next move of the app kept under `kept`, if `text` lists one that checks out. Throws when that can't be checked now. */
  async function step(kept: string, text: string): Promise<boolean> {
    const from = store.newestDid(kept);
    if (!committed(text).some((m) => m.from === from)) return false;
    const ours = store.builds(kept).filter((b) => b.record.identity?.id === from);
    const newest = ours.length ? ours.reduce((a, b) => (releaseLess(releaseOf(a.record), releaseOf(b.record)) ? b : a)) : undefined;
    const load = (async () => new Response(text)) as unknown as typeof fetch;
    let to = await committedMove(from, { keys: newest?.record.identity.keys ?? [], load });
    // No build of it here had keys to check with, or they changed since: as its document lists them now.
    if (!to && parseDid(from)?.method !== "key") to = await committedMove(from, { keys: keysFromDidDocument(await didDocument(from), from), load });
    if (!to || store.didsOf(kept).includes(to) || store.files(to).length) return false;
    // One it only passed through may be gone, and its feed is nobody's any more.
    const feed = committed(text).some((m) => m.from === to) ? undefined : updateFeedsFromDidDocument(await didDocument(to), to)[0];
    const label = await labelForId(kept);
    // Looked at again after the awaits: a file may have been made meanwhile.
    if (store.files(to).length || store.newestDid(kept) !== from) return false;
    store.takeMove(kept, to, feed, label);
    o.log(`${kept} moved to ${to}: its files here go on under that`);
    return true;
  }

  /** Takes its moves one after another, until `wanted` is one of its DIDs or none is left. Whether `wanted` is one. */
  async function follow(kept: string, text: string, wanted?: string): Promise<boolean> {
    const there = () => wanted !== undefined && store.didsOf(kept).includes(wanted);
    for (let n = 0; n < MOST_MOVES && !there(); n++) if (!(await step(kept, text))) break;
    return there();
  }

  /** The app with files here that became `app` by the moves `text` lists, the nearest one. Said of the list alone: nothing is checked yet. */
  function cameFrom(app: string, text: string): string | undefined {
    const moves = committed(text);
    const seen = new Set([app]);
    let now = [app];
    for (let n = 0; n < MOST_MOVES && now.length; n++) {
      now = moves.filter((m) => now.includes(m.to) && !seen.has(m.from)).map((m) => m.from);
      for (const did of now) {
        seen.add(did);
        const kept = store.keptDid(did);
        if (kept !== app && store.files(kept).length) return kept;
      }
    }
    return undefined;
  }

  return {
    /**
     * Whether a build kept here may still be put under a file, as its publisher says now: a key that signed it is listed,
     * and it isn't below the lowest build allowed, the DID document's or one a kept build states (alto.minimumBuild). Throws
     * why not. Answers what couldn't be read, when that is so: then it goes by what was last read.
     */
    async stillAllowed(build: BuildRow): Promise<string | undefined> {
      const { id, method, signers } = build.record.identity;
      const name = `Version ${releaseLabel(releaseOf(build.record))} of the app`;
      const kept = store.builds(build.did).filter((b) => b.record.identity.id === id);
      const last = kept.reduce((a, b) => (b.record.identity.verifiedAt > a.record.identity.verifiedAt ? b : a), build).record.identity;
      let { keys, floor = 0 } = last;
      let unread: string | undefined;
      if (method !== "key") {
        const res = await askDocument(id).catch((e: unknown) => String((e as Error)?.message ?? e));
        if (typeof res === "string" || res.status >= 500) unread = `Its publisher couldn't be asked now whether that build is withdrawn (${typeof res === "string" ? res : res.status})`;
        else {
          // No document is an answer too: nobody stands behind the app.
          const doc: unknown = res.ok ? await res.json() : undefined;
          keys = keysFromDidDocument(doc, id);
          floor = buildFloorFromDidDocument(doc, id) ?? 0;
        }
      }
      if (!signers.some((k) => keys.includes(k))) throw new Error(`${name} is withdrawn: its publisher no longer lists the key it is signed with.`);
      for (const { record } of kept) if (record.minimumBuild && record.identity.signers.some((k) => keys.includes(k))) floor = Math.max(floor, record.minimumBuild);
      if ((build.record.build ?? 0) < floor) throw new Error(`${name} is withdrawn: its publisher allows none below build ${floor}.`);
      return unread;
    },
    /**
     * The DID an app is kept under here, or undefined when that can't be told now: Alto's list is out of reach, or names a
     * move from an app with files here that doesn't check out. `makes`: the call may keep something new, so the list is read again.
     */
    async keptAs(app: string, makes: boolean): Promise<string | undefined> {
      const known = store.keptDid(app);
      if (known !== app || store.files(app).length || parseDid(app)?.method === "key") return known;
      // With no file of another app here, there is nothing it could have moved from.
      if (!store.files().length) return app;
      try {
        const text = await list(makes ? 0 : CALL_AGE_MS);
        const kept = cameFrom(app, text);
        if (!kept || (await follow(kept, text, app))) return store.keptDid(app);
        // It got files of its own during the waits.
        if (store.files(app).length) return app;
        throw new Error(`Alto lists its move from ${kept}, and the old publisher's proof doesn't check out here.`);
      } catch (e) {
        const why = (e as Error).message;
        if (said.get(app) !== why) o.log(`${app} has to wait, as it may be an app here that moved: ${why}`);
        said.set(app, why);
        return undefined;
      }
    },
    /** Before a round of updates of the app kept under `kept`. What can't be checked now leaves it as it is. */
    async round(kept: string): Promise<void> {
      await list(ROUND_AGE_MS).then((text) => follow(kept, text)).catch(() => {});
    },
    /** Before a build sent for the app kept under `kept` is checked: one signed as another DID is its own only after a move. */
    async accept(kept: string, bundle: Uint8Array): Promise<void> {
      let signed: string;
      try {
        signed = signedBundleId(bundle);
      } catch {
        // No signed bundle: keepBundle says so.
        return;
      }
      if (store.didsOf(kept).includes(signed)) return;
      try {
        await follow(kept, await list(CALL_AGE_MS), signed);
      } catch (e) {
        throw new DeployError(`That bundle is ${signed}, and altod couldn't check now whether ${kept} moved there: ${(e as Error).message}`, "move-unread", 503);
      }
    },
  };
}

/** The moves Alto lists as committed. */
function committed(text: string): { from: string; to: string }[] {
  const { moves } = JSON.parse(text) as { moves?: unknown };
  if (!Array.isArray(moves)) throw new Error("Alto's list of moved apps isn't one.");
  return moves.filter((m: { from?: unknown; to?: unknown; state?: unknown } | null) => m?.state === "committed" && typeof m.from === "string" && typeof m.to === "string") as { from: string; to: string }[];
}
