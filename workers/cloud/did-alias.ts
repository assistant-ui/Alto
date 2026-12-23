// One storage identity for an app across its DID moves (AUI-1063). Once Alto's host commits a move (did-moves.ts),
// the new DID's backend runs on the old DID's storage: its LiveWorkers (AppRunner, named by instanceName), its store
// (AppStore: deployments, rooms, grants, home files, trash, secrets), the person's Drive entries, Inbox notes, invites
// and notices. Nothing is copied, so nothing is left behind or written twice: devices still on the old DID and devices
// that switched use the same data, through the whole rollout, and the old DID's data is the app's data from then on.
//
// storageDid maps any app DID to the root of its chain of committed moves: the DID its storage was made under, typed
// StorageDid. An app's store and its files are reached only through appStore and appRunner, which take only that
// type: a DID from outside (an app token's aud, a DID in a URL or body, a role's holder) is mapped first, and a DID read
// back from storage is one already (keptDid). scripts/pre-push.sh refuses AppStore or AppRunner named any other way. What goes back to devices
// names the app by publicDid, the newest DID of its chain.
//
// What a person allowed the app in their account (AI and its spend, notifications, GitHub and Atmosphere, custom
// connections) is kept the same way, under the storage DID: the app keeps it across a move, nobody is asked again, and
// a grant turned off on either DID is off for both. The old publisher signed the move with its own key (identity.ts
// checkMove), and the new DID already runs on all of the app's data. Devices read each decision under every DID of the
// app (forDevices), whichever they still run.
//
// Until a move commits, both are the identity. The list is read from DidMoves at most every FRESH_MS per isolate (its
// committed() unsettled), and devices hear of a commit SETTLE_MS later, so every isolate maps a DID before any device
// runs it. If DidMoves can't be read and this isolate never read it, the call fails (and is retried), rather than put
// a moved app's data under the wrong name.
import type { DidMove } from "./did-moves";
import { instanceName } from "./routing";

declare const kept: unique symbol;
/**
 * A DID as the cloud names an app's storage by: storageDid's answer, or one read back from that storage (keptDid).
 * appStore and appRunner take only this, so a DID from outside can't name storage without being mapped.
 */
export type StorageDid = string & { readonly [kept]: true };

/**
 * A DID read back from a row the cloud wrote after mapping it: a runner's meta.app, a Drive row, an Inbox note or invite,
 * the DID an AppStore kept from its runners. Never a DID that came from a build, a record or a request (Deployed.did, an
 * app token, a call, a URL), which after a move may be the new DID: map those with storageDid. scripts/pre-push.sh
 * refuses keptDid on what looks like one.
 */
export const keptDid = (did: string): StorageDid => did as StorageDid;

/** The app's store (AppStore: deployments, rooms, grants, home files, trash, secrets). The one way to it. */
export function appStore(exports: any, did: StorageDid): any {
  return exports.AppStore.getByName(did);
}

/**
 * The store a DID had before its move committed: what was published and made under the new DID while the old one still
 * had the app. Nothing reads it as the app's any more. AppStore.join takes its newest build over, once.
 */
export const setAside = (exports: any, did: string): any => exports.AppStore.getByName(did);

/** The new DIDs whose builds this isolate knows joined their app's store. */
const joined = new Set<string>();

/**
 * `did`'s app's store, for its builds and feed. The first time one is asked for a DID that others moved to, the build
 * published under that DID before the move joins it (AppStore.join), so the DID's feed isn't empty from the commit until
 * the next publish. A store that can't take it now answers all the same, and is asked again.
 */
export async function storeOf(exports: any, did: string): Promise<any> {
  const kept = await storageDid(exports, did);
  const store = appStore(exports, kept);
  if (kept !== did && !joined.has(did)) {
    try {
      await store.join(did);
      joined.add(did);
    } catch (e) {
      console.log(JSON.stringify({ src: "alto-cloud", event: "store-join-failed", app: did, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    }
  }
  return store;
}

/** One of the app's files (an AppRunner). The one way to it: a fresh stub each call, as toRunner takes it. */
export function appRunner(exports: any, did: StorageDid, file: { className: string; name: string }): any {
  return exports.AppRunner.getByName(instanceName(did, file));
}

/** How long an isolate trusts its read of the committed moves. */
export const FRESH_MS = 30_000;
/** The longest chain followed: moves go only to DIDs in no other move (did-moves.ts), so chains are short and acyclic. */
const MAX_HOPS = 16;

interface Known {
  at: number;
  /** A move's `to` to its `from`. */
  back: Map<string, string>;
  /** A move's `from` to its `to`. */
  forward: Map<string, string>;
}

// Only settled values live across requests (a promise from one request can't settle in another).
let known: Known | undefined;

async function moves(exports: any): Promise<Known> {
  if (known && Date.now() - known.at < FRESH_MS && Date.now() >= known.at) return known;
  try {
    const list: DidMove[] = await exports.DidMoves.getByName("all").committed(false);
    known = { at: Date.now(), back: new Map(list.map((m) => [m.to, m.from])), forward: new Map(list.map((m) => [m.from, m.to])) };
  } catch (e) {
    if (!known) throw e;
  }
  return known;
}

function follow(map: Map<string, string>, did: string): string {
  let at = did;
  for (let i = 0; i < MAX_HOPS && map.has(at); i++) at = map.get(at)!;
  return at;
}

/** The DID `did`'s app keeps its storage under: itself, unless it is a committed move's target. */
export async function storageDid(exports: any, did: string): Promise<StorageDid> {
  if (!did.startsWith("did:")) return keptDid(did);
  return keptDid(follow((await moves(exports)).back, did));
}

/** The newest DID of `did`'s app: itself, unless it moved. What devices are told. */
export async function publicDid(exports: any, did: string): Promise<string> {
  if (!did.startsWith("did:")) return did;
  return follow((await moves(exports)).forward, did);
}

/** Every DID the app kept under `did` has had since, its newest last: what a device may still run it as. */
export async function allDids(exports: any, did: StorageDid): Promise<string[]> {
  const out: string[] = [did];
  const { forward } = await moves(exports);
  for (let at: string = did, i = 0; i < MAX_HOPS && forward.has(at); i++) out.push((at = forward.get(at)!));
  return out;
}

/** Where `did`'s app moved, when it did: such a DID takes no new deployments or secrets. */
export async function movedTo(exports: any, did: string): Promise<string | undefined> {
  return (await moves(exports)).forward.get(did);
}

/**
 * A person's decisions by app, as their account keeps them (each under its app's storage DID), for their devices: under
 * every DID of the app, so a device still on the old DID and one on the new read the same. One kept under a DID that
 * has since moved onto another's storage is set aside, like that DID's data.
 */
export async function forDevices<T>(exports: any, byApp: Record<string, T>): Promise<Record<string, T>> {
  const { back, forward } = await moves(exports);
  const out: Record<string, T> = {};
  for (const [did, v] of Object.entries(byApp)) {
    if (back.has(did)) continue;
    out[did] = v;
    for (let at = did, i = 0; i < MAX_HOPS && forward.has(at); i++) out[(at = forward.get(at)!)] = v;
  }
  return out;
}

/**
 * Decisions a device sends by the DID it runs, keyed for the account (each under its app's storage DID), and `answer`:
 * what the account says stands, back under the DIDs the device sent.
 */
export async function forAccount<T>(exports: any, patch: Record<string, T>): Promise<{ kept: Record<string, T>; answer: <U>(stands: Record<string, U>) => Record<string, U> }> {
  const names = await Promise.all(Object.keys(patch).map(async (did) => [did, await storageDid(exports, did)] as const));
  return {
    kept: Object.fromEntries(names.map(([did, kept]) => [kept, patch[did]!])),
    answer: (stands) => Object.fromEntries(names.filter(([, kept]) => Object.hasOwn(stands, kept)).map(([did, kept]) => [did, stands[kept]!])),
  };
}
