// What a page does with its own copy of an app beyond running it, each in a hidden boot page of the sandbox
// (workers/sandbox/src/boot.ts): erase it, check or apply an update, and keep its salt. The sandbox
// lets every page do these to its own copy, and only to its own (workers/sandbox/src/frame-policy.ts): the copy on the origin
// made for this page's origin, and its salt when it brings one.
import { labelIn, labelInSalted } from "../../../workers/dashboard/src/lib/swbn/identity.ts";
import { SALT_RE, toBase64url, writeFragment } from "../../../workers/dashboard/src/lib/fragment.ts";
import { hiddenBootFrame, SANDBOX_FLAGS } from "../../../workers/dashboard/src/lib/sandbox-frame.ts";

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

export function checkSalt(salt: string | undefined): string | undefined {
  if (salt === undefined) return undefined;
  if (!SALT_RE.test(salt)) throw new EmbedError("bad-salt", "A salt is 32 random bytes in base64url (43 characters): keepSalt() makes and keeps one.");
  return salt;
}

/** Where `id` runs for this page: its origin and its boot page's address (with the salt in its fragment). */
export async function copyOf(id: string, sandbox: string | undefined, salt: string | undefined): Promise<{ origin: string; boot: string }> {
  const label = salt ? await labelInSalted(id, location.origin, salt) : await labelIn(id, location.origin);
  const origin = sandboxOrigin(templateOf(sandbox), label);
  return { origin, boot: `${origin}/__appos/boot.html${salt ? writeFragment({ s: salt }) : ""}` };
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
  const { boot } = await copyOf(id, options.sandbox, checkSalt(options.salt));
  const copy = bundle.slice(0);
  const answer = await hiddenBoot(boot, (post) => post({ type: "appos:stage", bundle: copy, apply: options.apply === true }, [copy]), ["appos:staged"]).done;
  return {
    version: String(answer.version ?? ""),
    ...(typeof answer.build === "number" ? { build: answer.build } : {}),
    applied: answer.applied === true,
  };
}
