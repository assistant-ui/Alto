// First-party apps' move from did:web:appos.assistant-ui.workers.dev:apps:<app> to did:web:alto-os.com:apps:<app>
// (AUI-1063, the shell's move to alto-os.com: AUI-1052). One Worker answers both hosts, so both documents come from
// public/apps/<app>/did.json, the old DID's:
//   - on alto-os.com, the new DID's (newDocument): the key Mint holds (#mint; the keys kept as files, #alto and
//     #release, aren't listed there), the same build floor, its feed at feed.json beside it, and the old DID named as
//     the one it moved from. An app has none there until Mint made its new key (app-new-keys.json);
//   - on the old host, the old DID's as it is, with AltoMovedTo and the old key's proof once app-moves.json has one for
//     it (ALTO_APPS_MOVED is "1" in wrangler.jsonc). Landing a proof starts that app's move at the host,
//     and is Simon's to approve. An app with a set time
//     moves for good at the host's first check: taking its proof out cancels nothing. Any other is held 72 hours, and
//     taking it out while it is pending cancels it. scripts/app-moves.mjs makes the proofs, and its dry-run shows what
//     landing them changes, and which of the two each app gets.
// The new feed is feed.json, not updates.json: alto-os.com/apps/<app>/updates.json is the old DID's feed for the shell
// there (the catalog names feeds relative to itself) until the catalog names the new DIDs.
import proofs from "./app-moves.json" with { type: "json" };
import keyed from "./didkey-moves.json" with { type: "json" };
import newKeys from "./app-new-keys.json" with { type: "json" };
import { isUpdatesEntry } from "../../packages/app-bundle/src/swbn/platform-key.ts";

export const OLD_HOST = "appos.assistant-ui.workers.dev";
export const NEW_HOST = "alto-os.com";
const OLD_DID = /^did:web:appos\.assistant-ui\.workers\.dev:apps:([a-z0-9][a-z0-9-]{0,62})$/;
const NEW_DID = /^did:web:alto-os\.com:apps:([a-z0-9][a-z0-9-]{0,62})$/;

/** The app folder an old first-party DID names. */
export const oldApp = (did: string): string | undefined => OLD_DID.exec(did)?.[1];
/** The app folder a new first-party DID names. */
export const newApp = (did: string): string | undefined => NEW_DID.exec(did)?.[1];
export const oldDid = (app: string) => `did:web:${OLD_HOST}:apps:${app}`;
export const newDid = (app: string) => `did:web:${NEW_HOST}:apps:${app}`;
/** The new DID's update feed. */
export const newFeedPath = (app: string) => `/apps/${app}/feed.json`;

/**
 * Alto examples was published in a store of Mint's until Dec 30, 2026, when it moved here: its old DID, whose document
 * (from-mint.json) and last feed are served at its old address for good (the Worker's fromMint).
 */
export const FROM_MINT = {
  app: "examples",
  did: "did:web:appos.assistant-ui.workers.dev:mint:assistant-ui:examples",
  /** The one build its last feed lists: the cloud keeps it (AppBuilds.#makeRoom). */
  last: { version: "0.0.349", build: 349, hash: "0d0aefd3b7f008402e4db5aca2ddb3638cc8f473d3369eb5b3265080d2ea1854" },
  proof: "lmMCbEXNtovRzS12t0LEaLDgztHUEbV8R2poMvrVLRZylxJtSfAzxzBrCf-aYF5lsaBa1k4w8w6Q3wmzmWcBnMmXUn_sfz2liXbhDivHqXPHZfIywF1t5Mo2mfQQPmlw",
};

/** The ops the did:keys of Riff, Indexical and PR Summaries signed for their move here (Dec 24, 2026), by app folder. */
export const KEYED: Readonly<Record<string, { did: string }>> = { ...keyed, [FROM_MINT.app]: FROM_MINT };
/** The DID an app was before it moved here, where that isn't oldDid: a did:key for three, Mint's for one. */
export const keyedDid = (app: string): string | undefined => (Object.hasOwn(KEYED, app) ? KEYED[app]!.did : undefined);

/** Every DID a first-party app has had, its newest first; any other app's DID alone. */
export function firstPartyDids(did: string): string[] {
  const app = newApp(did) ?? oldApp(did) ?? Object.keys(KEYED).find((a) => KEYED[a]!.did === did);
  return app ? [newDid(app), keyedDid(app) ?? oldDid(app)] : [did];
}

/**
 * The copy of the app `did` among `apps`: the one that runs as it, else the one on its other first-party DID. Alto's own
 * lists change to the new DIDs at once, and a copy follows its move later, or not while a host
 * holds it back: it is the same app all along, never one to add again.
 */
export function copyOf<T extends { bundleId?: string }>(apps: Iterable<T>, did: string): T | undefined {
  const here: readonly T[] = Array.isArray(apps) ? apps : [...apps];
  const exact = here.find((a) => a.bundleId === did);
  if (exact) return exact;
  const aliases = firstPartyDids(did);
  return here.find((a) => a.bundleId !== undefined && aliases.includes(a.bundleId));
}

/** copyOf, to ask of the same `apps` for many DIDs: they are gone through once. */
export function copiesOf<T extends { bundleId?: string }>(apps: Iterable<T>): (did: string) => T | undefined {
  const first = firstOf(apps, (a) => a.bundleId);
  return (did) => first([did]) ?? first(firstPartyDids(did));
}
/** Of `all`, the first in its order that has any of the DIDs asked for. */
export function firstOf<T>(all: Iterable<T>, didOf: (one: T) => string | undefined): (dids: readonly string[]) => T | undefined {
  const by = new Map<string, { at: number; one: T }>();
  let at = 0;
  for (const one of all) {
    const did = didOf(one);
    if (did !== undefined && !by.has(did)) by.set(did, { at, one });
    at++;
  }
  return (dids) => {
    let first: { at: number; one: T } | undefined;
    for (const did of dids) {
      const hit = by.get(did);
      if (hit && (!first || hit.at < first.at)) first = hit;
    }
    return first?.one;
  };
}

/** The proof each app's old key signed (scripts/app-moves.mjs prove), by app folder: with ALTO_APPS_MOVED set, landing one starts that app's move. */
export const MOVE_PROOFS: Readonly<Record<string, string>> = proofs;

/**
 * The apps that moved first, for good since Dec 21, 2026. Their new documents list the old document's #mint key, and are
 * served by this list alone, whatever app-moves.json holds: their builds verify against them. Never take one out.
 */
export const MOVED_FIRST: ReadonlySet<string> = new Set([
  "aigateway", "bakeoff", "blueprints", "braindump", "calendar", "code", "codestorage", "docs", "files", "frame", "harvest", "lightbox", "mail", "markdown", "mint", "shiplog", "slides", "switchboard", "tracehub", "tracelake",
]);

/**
 * The P-384 key Mint made for the new DID, by app folder: any other app's, which is its document's only one
 * (scripts/app-moves.mjs keys), and one of MOVED_FIRST's (mint key rotate), listed beside the Ed25519 key it takes
 * over from. Never take one out once its app has a build it signed.
 */
export const NEW_KEYS: Readonly<Record<string, string>> = newKeys;

/** The old documents' keys kept as files (on the Mac mini, then offline): never listed on alto-os.com. */
const FILED_KEYS = ["alto", "release"];

type Doc = { id?: unknown; service?: unknown; [k: string]: unknown };
type Service = { id?: unknown; type?: unknown; serviceEndpoint?: unknown; [k: string]: unknown };
const typed = (s: Service, type: string) => (Array.isArray(s.type) ? s.type : [s.type]).includes(type);
const services = (d: Doc): Service[] => (Array.isArray(d.service) ? (d.service as Service[]).filter((s) => s && typeof s === "object") : []);

/**
 * The new DID's document, from the old DID's: every "<old>" and "<old>#…" named as the new DID's, so the keys sign
 * for it, but only Mint's (#mint) where it lists one: the old keys kept as files (#alto, #release) don't. With a key of
 * its own (NEW_KEYS) it lists that one alone, or, for the apps that moved first, before the old #mint, now #mint-1. Its
 * updates entry (with the same floor) points at its own feed, it has no move entries of the old one's, and it names the
 * old DID: in alsoKnownAs, or AltoMovedFrom for the apps that moved first.
 * Undefined for a document that isn't a first-party app's, and for an app that has yet to get its new key.
 */
export function newDocument(old: unknown): Doc | undefined {
  const d = old as Doc | null;
  const app = d && typeof d === "object" && typeof d.id === "string" ? oldApp(d.id) : undefined;
  if (!app) return undefined;
  const key = NEW_KEYS[app];
  if (!key && !MOVED_FIRST.has(app)) return undefined;
  const [from, to] = [oldDid(app), newDid(app)];
  const doc = JSON.parse(JSON.stringify(d).replaceAll(`"${from}"`, `"${to}"`).replaceAll(`"${from}#`, `"${to}#`)) as Doc;
  const methods = Array.isArray(doc.verificationMethod) ? (doc.verificationMethod as { id?: unknown }[]) : [];
  const made = key && { id: `${to}#mint`, type: "Multikey", controller: to, publicKeyMultibase: key };
  if (made && !MOVED_FIRST.has(app)) {
    doc.verificationMethod = [made];
    doc.assertionMethod = [`${to}#mint`];
    for (const rel of ["authentication", "capabilityInvocation", "capabilityDelegation"]) delete doc[rel];
    doc.alsoKnownAs = [from];
  } else if (made) {
    // Both of Mint's: builds the one before signed run for as long as it is listed.
    const before = methods.find((m) => m?.id === `${to}#mint`);
    doc.verificationMethod = [made, { ...before, id: `${to}#mint-1` }];
    doc.assertionMethod = [`${to}#mint`, `${to}#mint-1`];
    for (const rel of ["authentication", "capabilityInvocation", "capabilityDelegation"]) delete doc[rel];
  } else if (methods.some((m) => m?.id === `${to}#mint`)) {
    const filed = new Set(FILED_KEYS.map((k) => `${to}#${k}`));
    doc.verificationMethod = methods.filter((m) => !filed.has(m?.id as string));
    for (const rel of ["assertionMethod", "authentication", "capabilityInvocation", "capabilityDelegation"]) {
      if (Array.isArray(doc[rel])) doc[rel] = (doc[rel] as unknown[]).filter((r) => !(typeof r === "string" && filed.has(r)));
    }
  }
  doc.service = [
    ...services(doc)
      .filter((s) => !typed(s, "AltoMovedTo") && !typed(s, "AltoMovedFrom"))
      .map((s) => (isUpdatesEntry(s.type) ? { ...s, serviceEndpoint: `https://${NEW_HOST}${newFeedPath(app)}` } : s)),
    ...(made && !MOVED_FIRST.has(app) ? [] : [{ id: `${to}#moved-from`, type: "AltoMovedFrom", serviceEndpoint: from }]),
  ];
  return doc;
}

/** What alto-os.com serves for `app`, whose public/apps/<app>/did.json is `file`: an app's made there as it is, else its new DID's made from the old one's. */
export const servedOnNew = (app: string, file: unknown): Doc | undefined => ((file as Doc | null | undefined)?.id === newDid(app) ? (file as Doc) : newDocument(file));

/** Whether `did` is the old DID of an app that moved, or whose move is on. */
export const movedAway = (did: string): boolean => Object.hasOwn(MOVE_PROOFS, oldApp(did) ?? "");

/** The AltoMovedTo entry the old DID's document carries once the moves are live; undefined for an app with no proof. */
export function movedToEntry(app: string): Service | undefined {
  const proof = MOVE_PROOFS[app];
  return proof ? { id: `${oldDid(app)}#moved-to`, type: "AltoMovedTo", serviceEndpoint: newDid(app), proof } : undefined;
}

/** The old DID's document as the old host serves it: with movedToEntry when `live` (ALTO_APPS_MOVED), else as it is. */
export function oldDocument(old: unknown, live: boolean): unknown {
  const d = old as Doc | null;
  const app = d && typeof d === "object" && typeof d.id === "string" ? oldApp(d.id) : undefined;
  const entry = live && app ? movedToEntry(app) : undefined;
  return entry ? { ...d, service: [...services(d!).filter((s) => !typed(s, "AltoMovedTo")), entry] } : old;
}

