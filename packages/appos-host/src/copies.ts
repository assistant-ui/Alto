// What a page does with its own copy of an app beyond running it, each in a hidden boot page of the sandbox
// (workers/sandbox/src/boot.ts): erase it, check or apply an update, and keep its salt. The sandbox
// lets every page do these to its own copy, and only to its own (workers/sandbox/src/frame-policy.ts): the copy on the origin
// made for this page's origin, and its salt when it brings one.
import { asTrust, copyKey, labelIn, labelInKeyed, type Trust } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { SALT_RE, toBase64url, writeFragment } from "../../../workers/dashboard/src/lib/fragment.ts";
import { hiddenBootFrame, SANDBOX_FLAGS, warmSandboxOrigin } from "../../../workers/dashboard/src/lib/sandbox-frame.ts";

/** The iframe's sandbox flags: the same as appOS's app frames. */
export { SANDBOX_FLAGS };

/** The hosted sandbox: one origin per app and page. */
export const DEFAULT_SANDBOX = "https://{key}.apps.auiusercontent.com";

/** The label of the sandbox origin that keeps each page's salt (workers/sandbox/src/config.ts). */
const KEEP_LABEL = "appos-keep";

export class EmbedError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "EmbedError";
    this.code = code;
  }
}

/**
 * In an app's own page (an origin `<label>.<sandbox host>`, its label 26 base32 characters), the sandbox it runs in, as a template: its
 * apps run beside it, in a local or test sandbox too, not in the hosted one.
 */
export function ownSandbox(at: Pick<Location, "protocol" | "hostname" | "port"> = location): string | undefined {
  const m = /^[a-z2-7]{26}\.(.+)$/.exec(at.hostname);
  return m ? `${at.protocol}//{key}.${m[1]}${at.port ? `:${at.port}` : ""}` : undefined;
}

/** The app's origin for a sandbox template. */
export function sandboxOrigin(template: string, key: string): string {
  if (!template.includes("{key}")) throw new EmbedError("bad-sandbox", `The sandbox "${template}" has no {key}.`);
  return new URL(template.replace("{key}", key)).origin;
}

/** The template this page uses: `sandbox`, else the one an app's own page runs in, else the hosted one. */
export const templateOf = (sandbox?: string) => sandbox ?? ownSandbox() ?? DEFAULT_SANDBOX;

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
 * Where `id` runs for this page: its origin and its boot page's address. With a salt, the fragment carries the app's key
 * from it (copyKey), never the salt: the app can read its boot pages' addresses.
 */
export async function copyOf(id: string, sandbox: string | undefined, salt: string | undefined): Promise<{ origin: string; boot: string }> {
  const key = salt ? await copyKey(salt, id) : undefined;
  const label = key ? await labelInKeyed(id, location.origin, key) : await labelIn(id, location.origin);
  const origin = sandboxOrigin(templateOf(sandbox), label);
  return { origin, boot: `${origin}/__appos/boot.html${key ? writeFragment({ k: key }) : ""}` };
}

/**
 * Where this page keeps what the sandbox checks each of its copies of an app against: the identity it last verified
 * there (the keys pinned, when its DID was last read). The sandbox can't keep it: the app writes everything its own
 * origin stores, so it could pin its own keys. (Which builds may run there, the copy keeps itself.) Each record
 * is a string, kept as given, under its copy's origin (one per app, page and salt). Default: this page's localStorage.
 * A record lost (storage cleared) makes the copy's next open check the app as a first install.
 */
export interface TrustStore {
  get(copy: string): string | null | undefined | Promise<string | null | undefined>;
  set(copy: string, record: string): void | Promise<void>;
}

const TRUST_KEY = "appos-host:trust:";

/** localStorage, or memory for this page load when the browser refuses it. */
export function browserTrustStore(): TrustStore {
  const memory = new Map<string, string>();
  return {
    get(copy) {
      try {
        return localStorage.getItem(TRUST_KEY + copy) ?? memory.get(copy);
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

/** The copy's record, or none (`{}`: checked as a first install). A store that fails counts as none. */
export async function readTrust(store: TrustStore, copy: string): Promise<Trust> {
  try {
    const raw = await store.get(copy);
    return (raw ? asTrust(JSON.parse(raw)) : undefined) ?? {};
  } catch {
    return {};
  }
}

/** Keeps the record the boot page answered with (appos:loaded, appos:staged), when it is one. */
export async function keepTrust(store: TrustStore, copy: string, raw: unknown): Promise<Trust | undefined> {
  const trust = asTrust(raw);
  if (!trust) return undefined;
  await Promise.resolve(store.set(copy, JSON.stringify(trust))).catch(() => {});
  return trust;
}

const HIDDEN_TIMEOUT_MS = 20_000;

/**
 * Opens a boot page at `url` in a hidden frame, sends what `start` posts once it is ready, and resolves with the first
 * message whose type is in `until` (an appos:error rejects). `other` sees every other message from it.
 */
export function hiddenBoot(
  url: string,
  start: (post: (msg: unknown, transfer?: Transferable[]) => void) => void,
  until: string[],
  other?: (data: Record<string, unknown>) => void,
  timeoutMs = HIDDEN_TIMEOUT_MS,
): { done: Promise<Record<string, unknown>>; cancel: () => void } {
  return hiddenBootFrame(url, start, until, {
    timeoutMs,
    onOther: other,
    makeError: (code, message) => new EmbedError(code, message),
  });
}

/** Erases this page's copy of the app `id`: its data and the sandbox's stored bundle. */
export async function eraseCopy(id: string, sandbox?: string, salt?: string): Promise<void> {
  const { boot } = await copyOf(id, sandbox, checkSalt(salt));
  await hiddenBoot(boot, (post) => post({ type: "appos:erase", id }), ["appos:erased"]).done;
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
  const salt = checkSalt(fresh) ?? toBase64url(crypto.getRandomValues(new Uint8Array(32)));
  const origin = sandboxOrigin(templateOf(options.sandbox), KEEP_LABEL);
  const answer = await hiddenBoot(`${origin}/__appos/boot.html`, (post) => post({ type: "appos:keep-salt", salt }), ["appos:salt"]).done;
  const kept = answer.salt;
  return typeof kept === "string" && SALT_RE.test(kept) ? kept : salt;
}

export interface StageOptions {
  sandbox?: string;
  salt?: string;
  /** Where this page keeps its copies' records (EmbedOptions.trustStore): the same one its embeds use. */
  trustStore?: TrustStore;
  /** Store it as the copy's app (it runs from the next open); without, only check it. */
  apply?: boolean;
}

/**
 * Checks an update for this page's copy of an app while it runs, as appOS checks its updates: `bundle`, a signed .swbn,
 * must pass every install check (signatures, the DID's keys now, the origin) and be a higher build than the one the
 * copy holds. With `apply`, the copy stores it, and the app runs it from its next open. Rejects with the sandbox's
 * reason otherwise.
 */
export async function stageBundle(id: string, bundle: ArrayBuffer, options: StageOptions = {}): Promise<{ version: string; build?: number; applied: boolean }> {
  const { origin, boot } = await copyOf(id, options.sandbox, checkSalt(options.salt));
  const store = options.trustStore ?? browserTrustStore();
  const trust = await readTrust(store, origin);
  const copy = bundle.slice(0);
  const apply = options.apply === true;
  // An update: newer than the build the copy last ran, as its record says. (Whether the copy may run it at all is the
  // sandbox's own record of the builds it ran.)
  const current = trust.highest;
  const answer = await hiddenBoot(boot, (post) => post({ type: "appos:stage", bundle: copy, apply, trust, ...(current && { current }) }, [copy]), ["appos:staged"]).done;
  // Only an update stored moves the record on: a build checked but not stored hasn't run.
  if (apply && answer.applied === true) await keepTrust(store, origin, answer.trust);
  return {
    version: String(answer.version ?? ""),
    ...(typeof answer.build === "number" ? { build: answer.build } : {}),
    applied: answer.applied === true,
  };
}
