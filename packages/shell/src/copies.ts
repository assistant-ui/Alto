// What a page does with its own copy of an app beyond running it, each in a hidden boot page of the sandbox:
// erase it, check or apply an update, and keep its salt. The sandbox
// lets every page do these to its own copy, and only to its own: the copy on the origin
// made for this page's origin, and its salt when it brings one.
import { asTrust, bundleUrlId, chainOf, copyKey, labelIn, labelInChain, parseDid, SALT_RE, takesSalt, type Trust } from "../../app-bundle/src/swbn/identity.ts";
import { normalizeAppUrl } from "../../protocol/src/remote-app-url.ts";
import { toBase64Url } from "../../app-bundle/src/swbn/keys.ts";
import { confirmTrust, hiddenBootFrame, warmSandboxOrigin } from "./sandbox-frame.ts";
import { bytesHash, innerBundle } from "../../app-bundle/src/swbn/integrity.ts";
import { sha256Hex } from "../../app-bundle/src/swbn/digest.ts";
import { readManifest, type ManifestInfo } from "../../app-bundle/src/swbn/manifest.ts";
import { embedRecordKeys, manifestKept, readEmbedCache, writeEmbedRecord } from "./embed-cache.ts";
import type { Release } from "../../app-bundle/src/swbn/release.ts";
import { BOOT_PATH, KEEP_LABEL, LOCAL_HTTP_HOSTS } from "../../../workers/sandbox/src/config.ts";

/** The hosted sandbox: one origin per app and page. */
export const DEFAULT_SANDBOX = "https://{key}.apps.auiusercontent.com";

export class EmbedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EmbedError";
    this.code = code;
  }
}

/**
 * In an app's own page (an origin `<label>.<sandbox host>`, its label 52 base32 characters), the sandbox it runs in, as a template: its
 * apps run beside it, in a local or test sandbox too, not in the hosted one.
 */
export function ownSandbox(at: Pick<Location, "protocol" | "hostname" | "port"> = location): string | undefined {
  const m = /^[a-z2-7]{52}\.(.+)$/.exec(at.hostname);
  return m ? `${at.protocol}//{key}.${m[1]}${at.port ? `:${at.port}` : ""}` : undefined;
}

/** The app's origin for a sandbox template. */
export function sandboxOrigin(template: string, key: string): string {
  if (!template.includes("{key}")) throw new EmbedError("bad-sandbox", `The sandbox "${template}" has no {key}.`);
  return new URL(template.replace("{key}", key)).origin;
}

/** The template this page uses: `sandbox`, else the one an app's own page runs in, else the hosted one. */
const templateOf = (sandbox?: string) => sandbox ?? ownSandbox() ?? DEFAULT_SANDBOX;

/** What a page's Content-Security-Policy lists in frame-src to let it frame the sandbox. */
export const frameSource = (sandbox?: string) => templateOf(sandbox).replace("{key}", "*");

/**
 * Throws in a page the hosted sandbox lets frame nothing (its frame-ancestors, EMBEDDER_SOURCES):
 * all the page would see is a frame that never answers. Any other sandbox has rules of its own.
 */
export function checkPage(sandbox?: string) {
  if (templateOf(sandbox) !== DEFAULT_SANDBOX) return;
  // The page's origin as the browser gives it to the sandbox: "null" for a file or a sandboxed frame.
  const at = window.origin === "null" ? undefined : new URL(window.origin);
  if (at?.protocol === "https:" || (at?.protocol === "http:" && LOCAL_HTTP_HOSTS.includes(at.hostname))) return;
  const page = at ? `a page at ${window.origin}` : "a page with no origin (a file, or a sandboxed frame)";
  throw new EmbedError("no-sandbox", `Alto apps can't run in ${page}. Serve the page over https, or for development at http://localhost or http://127.0.0.1.`);
}

/**
 * Warms a shared TLS/H2 connection to the sandbox's wildcard domain in the subframe socket partition using the non-app
 * keep origin, so a cold embed's boot.html coalesces onto it once the bundle's head reveals the app's DID.
 */
export function preconnectSandbox(sandbox?: string) {
  try {
    warmSandboxOrigin(sandboxOrigin(templateOf(sandbox), KEEP_LABEL));
  } catch {
    // Bad template: reported when copyOf validates it.
  }
}

export function checkSalt(salt: string | undefined): string | undefined {
  if (salt === undefined) return undefined;
  if (!SALT_RE.test(salt)) throw new EmbedError("bad-salt", "A salt is 32 random bytes in base64url (43 characters): keepSalt() makes and keeps one.");
  return salt;
}

/**
 * The id a page's copy of `app` is made for, as embedApp gives it: a signed app's DID as it is; an unsigned bundle's
 * URL (bundleUrlId), or an app from a URL's normalized address (`{ remote }`, normalizeAppUrl), each read against this
 * page's address.
 */
export function copyId(app: string | URL | { remote: string | URL }): string {
  if (typeof app === "object" && "remote" in app) {
    const base = normalizeAppUrl(new URL(app.remote, location.href).href);
    if (typeof base !== "string") throw new EmbedError("bad-url", base.error);
    return base;
  }
  const raw = String(app);
  if (raw.startsWith("did:")) {
    if (!parseDid(raw)) throw new EmbedError("bad-identity", `"${raw}" is not a DID Alto runs (did:key, did:web, did:plc).`);
    return raw;
  }
  const id = bundleUrlId(new URL(raw, location.href).href);
  if (!id) throw new EmbedError("unsigned", "An unsigned bundle (.wbn) needs an https URL (or http on localhost, *.localhost or 127.0.0.1).");
  return id;
}

/** The origin of the copy of `id` (copyId) in a frame of `parent`: salted with `salt` where it takes one (takesSalt). */
async function originOf(id: string, parent: string, sandbox: string | undefined, salt: string | undefined, as = (label: string) => Promise.resolve(label)): Promise<{ origin: string; key?: string }> {
  const key = salt && takesSalt(id) ? await copyKey(salt, id) : undefined;
  const label = key ? await labelInChain(id, await chainOf(parent, key)) : await labelIn(id, parent);
  return { origin: sandboxOrigin(templateOf(sandbox), await as(label)), key };
}

/**
 * The origin `app` runs on in a frame of the page at `parent` (its origin; default this page's), as embedApp puts it
 * there: one origin per app and page, the whole label (52 base32 characters). `app` as embedApp's `src` names it: a
 * signed app by its DID, an unsigned bundle by its URL, an app from a URL as `{ remote }`. `sandbox` and `salt` as
 * embedApp's; only a signed app takes the salt (takesSalt). For a page that talks to its app's frame by origin, or another shell
 * that frames apps itself, so neither copies how the label is made.
 */
export async function copyOrigin(app: string | URL | { remote: string | URL }, options: { parent?: string; sandbox?: string; salt?: string } = {}): Promise<string> {
  return (await originOf(copyId(app), options.parent ?? location.origin, options.sandbox, checkSalt(options.salt))).origin;
}

/**
 * Where `id` runs for this page: its origin, its boot page's URL, and (with a salt) the app's copy key (`key`) to pass
 * in boot/erase postMessage commands. A salted origin is one the app can prove is its own (labelInChain). `as`: the label it
 * runs on in place of its own (sealed.ts).
 */
export async function copyOf(id: string, sandbox: string | undefined, salt: string | undefined, as?: (label: string) => Promise<string>): Promise<{ origin: string; boot: string; key?: string }> {
  checkPage(sandbox);
  const { origin, key } = await originOf(id, location.origin, sandbox, salt, as);
  return { origin, boot: `${origin}${BOOT_PATH}`, ...(key ? { key } : {}) };
}

/**
 * Where this page keeps what the sandbox checks each of its copies of an app against: the identity it last verified
 * there (the DID's keys, and when it was last read). The sandbox can't keep it: the app writes everything its own
 * origin stores, so it could put off the next read of its DID. (Which builds may run there, the copy keeps itself.) Each record
 * is a string, kept as given, under its copy's origin (one per app, page and salt). Default: this page's localStorage.
 * A record lost (storage cleared) makes the copy's next open check the app as a first install.
 */
export interface TrustStore {
  get(copy: string): string | null | undefined | Promise<string | null | undefined>;
  set(copy: string, record: string): void | Promise<void>;
}

const TRUST_KEY = "alto-host:trust:";
/** Its prefix before the Alto rename: a record there is read when the new key has none. */
const OLD_TRUST_KEY = "appos-host:trust:";

// One per page, shared by every store object: stageApp and each embed see the same records.
const trustMemory = new Map<string, string>();

/** localStorage, or memory for this page load when the browser refuses it. */
export function browserTrustStore(): TrustStore {
  const memory = trustMemory;
  return {
    get(copy) {
      try {
        return localStorage.getItem(TRUST_KEY + copy) ?? memory.get(copy) ?? localStorage.getItem(OLD_TRUST_KEY + copy);
      } catch {
        return memory.get(copy);
      }
    },
    set(copy, record) {
      memory.set(copy, record);
      try {
        localStorage.setItem(TRUST_KEY + copy, record);
      } catch {
        // Storage blocked or full: this page load keeps it.
      }
    },
  };
}

/**
 * The copy's record, or none (`{}`: checked as a first install). A store that fails counts as none. A copy with no record
 * yet takes its old origin's (before AUI-941 a label was its first 26 characters), as its data moves from there too.
 */
export async function readTrust(store: TrustStore, copy: string): Promise<Trust> {
  try {
    const old = copy.replace(/^(https?:\/\/)([a-z2-7]{26})[a-z2-7]{26}\./, "$1$2.");
    const raw = (await store.get(copy)) ?? (old !== copy ? await store.get(old) : undefined);
    return (raw ? asTrust(JSON.parse(raw)) : undefined) ?? {};
  } catch {
    return {};
  }
}

/** Keeps the record the boot page answered with (alto:loaded, alto:staged), when it is one. */
export async function keepTrust(store: TrustStore, copy: string, raw: unknown): Promise<Trust | undefined> {
  const trust = asTrust(raw);
  if (!trust) return undefined;
  await Promise.resolve(store.set(copy, JSON.stringify(trust))).catch(() => {});
  return trust;
}

const HIDDEN_TIMEOUT_MS = 20_000;

/**
 * Opens a boot page at `url` in a hidden frame, sends what `start` posts once it is ready, and resolves with the first
 * message whose type is in `until` (an alto:error rejects).
 */
const hiddenBoot = (url: string, start: (post: (msg: unknown, transfer?: Transferable[]) => void) => void, until: string[]) =>
  hiddenBootFrame(url, start, until, { timeoutMs: HIDDEN_TIMEOUT_MS, inView: true, makeError: (code, message) => new EmbedError(code, message) }).done;

/** Erases this page's copy of the app `id`: its data and the sandbox's stored bundle. */
export async function eraseCopy(id: string, sandbox?: string, salt?: string, as?: (label: string) => Promise<string>): Promise<void> {
  const { boot, key } = await copyOf(id, sandbox, checkSalt(salt), as);
  await hiddenBoot(boot, (post) => post({ type: "alto:erase", id, ...(key ? { key } : {}) }), ["alto:erased"]);
}

export interface KeepSaltOptions {
  /** The sandbox origin template (EmbedOptions.sandbox). */
  sandbox?: string;
}

/**
 * The salt this page keeps for its apps (EmbedOptions.salt), kept by the sandbox too, for this page's origin: the one
 * it kept already, else `fresh` (or a new one), kept now. A page keeps its own copy and calls this once it has none (a
 * visitor who cleared the page's storage but not the sandbox's gets the old one back, and with it their apps' data).
 * Browsers keep the sandbox's copy per top-level site, as they keep the apps' data.
 */
export async function keepSalt(fresh?: string, options: KeepSaltOptions = {}): Promise<string> {
  const salt = checkSalt(fresh) ?? toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  checkPage(options.sandbox);
  const origin = sandboxOrigin(templateOf(options.sandbox), KEEP_LABEL);
  const answer = await hiddenBoot(`${origin}${BOOT_PATH}`, (post) => post({ type: "alto:keep-salt", salt }), ["alto:salt"]);
  const kept = answer.salt;
  return typeof kept === "string" && SALT_RE.test(kept) ? kept : salt;
}

/**
 * An applied update is the copy the sandbox holds now, whole (stored under `hash`, the SHA-256 of its bytes; `build`,
 * the SHA-256 of its integrity section): this page's records of the app say so, so an open without the network asks for that build
 * by it, not the one it replaced. The next open with the network reads the URL as usual (no direct open).
 */
function noteApplied(did: string, hash: string, build: string, manifest: ManifestInfo, release: Release) {
  try {
    for (const key of embedRecordKeys()) {
      const entry = readEmbedCache(key);
      if (entry?.did !== did) continue;
      const { primaryPath: _old, ...rest } = entry;
      writeEmbedRecord(key, { ...rest, hash: build, manifest: manifestKept(manifest.permissions, release), stored: hash });
    }
  } catch {
    // Storage blocked or full: the next online open reads the URL again.
  }
}

export interface StageOptions {
  sandbox?: string;
  salt?: string;
  /** Where this page keeps its copies' records (EmbedOptions.trustStore): the same one its embeds use. */
  trustStore?: TrustStore;
  /** Store the update for this copy. Omit to check only. The next online open still reads the embed's src. */
  apply?: boolean;
}

/** stageApp for a bundle already read: `bundle`, a signed .wbn of the app `id`. What it checks and what `apply` does is said there. */
export async function stageBundle(id: string, bundle: ArrayBuffer, options: StageOptions = {}): Promise<{ version: string; build?: number; applied: boolean }> {
  const { origin, boot, key } = await copyOf(id, options.sandbox, checkSalt(options.salt));
  const store = options.trustStore ?? browserTrustStore();
  const trust = await readTrust(store, origin);
  const copy = bundle.slice(0);
  const apply = options.apply === true;
  // An update: newer than the build the copy last ran, as its record says. (Whether the copy may run it at all is the
  // sandbox's own record of the builds it ran.)
  const current = trust.highest;
  // The release is read here, from the bytes this page sends: the hidden page shares the app's origin, whose code can
  // answer in its place, so its word on the version, the build or the keys is never kept.
  const inner = innerBundle(new Uint8Array(bundle));
  const manifest = readManifest(inner);
  const release = { version: manifest.version ?? "0", ...(manifest.build !== undefined ? { build: manifest.build } : {}) };
  const answer = await hiddenBoot(boot, (post) => post({ type: "alto:stage", bundle: copy, apply, trust, ...(key ? { key } : {}), ...(current && { current }) }, [copy]), ["alto:staged"]);
  // Only an update stored moves the record on: a build checked but not stored hasn't run. Its identity only as this
  // page's own read of the DID confirms it (confirmTrust).
  if (apply && answer.applied === true) {
    const confirmed = await confirmTrust(id, trust, asTrust(answer.trust));
    await keepTrust(store, origin, { ...confirmed, highest: release });
    // Its hashes are this page's own, of the bytes it sent: the answer's could pin the copy to a build the app chose.
    noteApplied(id, await sha256Hex(new Uint8Array(bundle)), await bytesHash(new Uint8Array(bundle)), manifest, release);
  }
  return { ...release, applied: answer.applied === true };
}
