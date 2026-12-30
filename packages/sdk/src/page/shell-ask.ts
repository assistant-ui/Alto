import { NO_CHECKED_PARENT, parentOrigin } from "./parent-origin.ts";
import { CloudError } from "./cloud-error.ts";
import type { SdkRequestName } from "../../../protocol/src/shell-requests.ts";
import type { ShellRequestData, ShellRequestOp, ShellRequestOpData, ShellRequestOpReply, ShellRequestReply, ShellRequestShapes } from "./shell-request-shapes.ts";

// --- The shell, over postMessage

/** Whether a message is the shell's: from this frame's parent, on the parent's origin as parentOrigin says it. */
export function fromShell(e: MessageEvent, origin = parentOrigin()): boolean {
  return e.source === window.parent && (!origin || e.origin === origin);
}

let seq = 0;
export const nextSeq = () => ++seq;

/** This app's origin proof (the sandbox's /__alto/proof): its DID and chain. */
export async function originProof(): Promise<{ did: string; chain: string }> {
  const proof = (await fetch("/__alto/proof")
    .then((r) => (r.ok ? r.json() : undefined))
    .catch(() => undefined)) as { did?: string; chain?: string } | undefined;
  if (!proof?.did || !proof.chain) throw new CloudError("no-proof", "This copy of the app isn't on an origin Alto can vouch for, so it can't prove which app it is.");
  return { did: proof.did, chain: proof.chain };
}

/**
 * Takes the whole tab to a sign-in's start (liveWorker.oauth's signIn: the host's /dbcr/<DID>/start). Alto adds its
 * way back (its /dbcr/callback and which window to reopen), after asking the person; a no rejects with "declined".
 * From the tap itself, else "needs-user-gesture". Outside Alto it goes there itself.
 */
export async function signInRedirect(url: string): Promise<void> {
  if (window.parent === window) {
    location.assign(url);
    return;
  }
  await ask("alto:sign-in-redirect", { url }, PERSON_MS);
}

/**
 * How long a request waits when Alto asks the person first (a sign-in, a permission, a connection, an install): they
 * take their time, and the shell answers once they decide or cancel, so it never times out while the dialog is up.
 */
export const PERSON_MS = 24 * 3600_000;

type Asked<F extends string> = { [K in SdkRequestName]: ShellRequestShapes[K] extends Record<F, unknown> ? K : never }[SdkRequestName];

export function ask<K extends Asked<"reply">>(type: K, data?: ShellRequestData<K>, timeoutMs?: number, transfer?: Transferable[]): Promise<ShellRequestReply<K>>;
export function ask<K extends Asked<"ops">, O extends ShellRequestOp<K>>(type: K, data: { op: O } & ShellRequestOpData<K, O>, timeoutMs?: number, transfer?: Transferable[]): Promise<ShellRequestOpReply<K, O>>;
export function ask<T>(type: "alto:experimental-site", data: object, timeoutMs?: number, transfer?: Transferable[], press?: boolean): Promise<T>;
/** Asks the Alto shell; it answers only frames it opened, on their own origin. `press`: with the browser's word on whether the person just pressed here. */
export function ask<T>(
  type: SdkRequestName | "alto:experimental-site",
  data: object = {},
  timeoutMs = 20_000,
  transfer: Transferable[] = [],
  press = false,
): Promise<T> {
  if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from Alto."));
  const id = `${Date.now()}-${nextSeq()}`;
  const origin = parentOrigin();
  // Alto's agent checked no parent here: the page framing this one is nobody's shell.
  if (origin === NO_CHECKED_PARENT) return Promise.reject(new CloudError("no-shell", "Alto couldn't check the page this app runs in."));
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      removeEventListener("message", onMessage);
      reject(new CloudError("timeout", "Alto didn't answer. Try again.", 0, { type }));
    }, timeoutMs);
    const onMessage = (e: MessageEvent) => {
      if (!fromShell(e, origin)) return;
      const d = e.data as { type?: string; id?: string; error?: string; message?: string } | null;
      if (d?.type !== `${type}:reply` || d.id !== id) return;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      // The shell may add details (version, build, hash) next to the code.
      if (d.error) reject(new CloudError(d.error, d.message ?? d.error, 0, d as Record<string, unknown>));
      else resolve(d as T);
    };
    addEventListener("message", onMessage);
    // The request carries nothing secret; the answer goes to this origin only.
    if (press) window.parent.postMessage({ ...data, type, id }, { targetOrigin: origin ?? "*", transfer, includeUserActivation: true } as WindowPostMessageOptions);
    else window.parent.postMessage({ ...data, type, id }, origin ?? "*", transfer);
  });
}

/** Where Alto's agent on the page finds mayRestart (workers/sandbox/src/inject.ts). */
export const ON_RESTART = "alto:on-restart";
export const restartListeners = new Set<() => boolean | void | Promise<boolean | void>>();
/** When a "not now" goes out though another listener is still saving: after the 3 s that Update gives it, well before the 10 s that Alto waits (workers/dashboard/src/apps/updates/build-moves.ts). */
const NOT_NOW_MS = 5000;
/** Every listener's word on a restart (alto.onRestart): false when one says so, though another throws or isn't done; true when all do, else nothing. */
export async function mayRestart(): Promise<boolean | undefined> {
  const late = new Promise((go) => setTimeout(go, NOT_NOW_MS));
  const asked = [...restartListeners].map(async (fn) => fn());
  // Known as soon as one says false, else once all are done.
  const no = await Promise.any(asked.map(async (word) => (await word) === false || Promise.reject())).catch(() => false);
  if (no) return Promise.race([Promise.allSettled(asked), late]).then(() => false);
  // All are done: what one threw is thrown here.
  const said = await Promise.all(asked);
  return said.length > 0 && said.every((s) => s === true) ? true : undefined;
}

/** Tells the shell something it doesn't answer (alto:badge). Outside a shell, nothing. */
export function tell(type: string, data: Record<string, unknown>) {
  if (window.parent === window) return;
  try {
    window.parent.postMessage({ ...data, type }, parentOrigin() ?? "*");
  } catch {
    // A parent that went away.
  }
}
