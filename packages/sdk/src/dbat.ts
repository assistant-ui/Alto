// DBAT's requester side (workers/dashboard/dbat.ts in Alto): an app asks its host's broker, a frame of the host's that
// its shell shows beside it, for a token of its own, window to window, so the shell never holds it. The shell only
// says where the broker is (its frame name) and the host's origin. Both directions name an exact origin: the request
// goes only to a frame on the host's origin, and only an answer from there counts. A shell that points elsewhere can
// only keep the token from coming; it can't read or fake one (the host signs it). The app's own calls with it
// (backend.fetch) go only to the host of what they reach (callTarget), never to one the shell names.
import { loopback, webOrigin } from "../../protocol/src/web-origin.ts";
import { CLOUD, parseLiveWorkerId } from "../../../workers/dashboard/src/lib/live-workers/model.ts";
import { shellOnlyCall } from "../../protocol/src/shell-calls.ts";

export interface BrokerInfo {
  /** The broker's frame name in the shell. */
  frame: string;
  /** The host's origin. */
  host: string;
}

export interface DbatToken {
  token: string;
  /** Seconds it lasts from when it came. */
  expires_in: number;
}

export class DbatError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(
      code === "login_required"
        ? "Sign in to your Alto host first."
        : code === "consent_required"
          ? "Allow Alto to use your account on that host first."
          : code === "wrong_origin"
            ? "That host doesn't recognize this app."
            : code === "timeout"
              ? "That host didn't answer. Try again."
              : `That host refused the request (${code}).`,
    );
    this.code = code;
    this.name = "DbatError";
  }
}

/** The host's origin as the shell gave it: https (http on this machine), an origin and nothing more. */
export const hostOrigin = (raw: unknown): string | undefined => webOrigin(raw, 2048);

/** The windows that may be the broker: the shell's frame of that name, else each of the shell's frames. */
function candidates(frame: string): Window[] {
  const shell = window.parent;
  try {
    const named = (shell as unknown as Record<string, Window | undefined>)[frame];
    if (named && named !== window && typeof named.postMessage === "function") return [named];
  } catch {
    /* not exposed across origins here */
  }
  const out: Window[] = [];
  for (let i = 0; i < shell.frames.length; i++) if (shell.frames[i] !== window) out.push(shell.frames[i]!);
  return out;
}

/**
 * Asks the broker for this app's token: `{ did, chain }` (the app's proof of its origin) to the host's origin exactly.
 * interaction_required means the broker shows its own button; the broker says dbat:ready after the tap, and the ask
 * goes again. Rejects with a DbatError: wrong_origin, login_required, consent_required, timeout, or another of the
 * broker's errors.
 */
export function askBroker(info: BrokerInfo, proof: { did: string; chain: string }, timeoutMs = 120_000): Promise<DbatToken> {
  const host = hostOrigin(info.host);
  if (!host || window.parent === window) return Promise.reject(new DbatError("no_broker"));
  const targets = candidates(info.frame);
  return new Promise((resolve, reject) => {
    const send = () => {
      for (const w of targets) {
        try {
          w.postMessage({ type: "dbat:token", did: proof.did, chain: proof.chain }, host);
        } catch {
          /* gone */
        }
      }
    };
    const done = () => {
      clearTimeout(timer);
      removeEventListener("message", onMessage);
    };
    const timer = setTimeout(() => (done(), reject(new DbatError("timeout"))), timeoutMs);
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== host || !targets.includes(e.source as Window)) return;
      const d = e.data as { type?: unknown; token?: unknown; expires_in?: unknown; error?: unknown } | null;
      if (d?.type === "dbat:token" && typeof d.token === "string") {
        done();
        resolve({ token: d.token, expires_in: typeof d.expires_in === "number" ? d.expires_in : 0 });
      } else if (d?.type === "dbat:ready") send();
      else if (d?.type === "dbat:error" && d.error !== "interaction_required") {
        done();
        reject(new DbatError(typeof d.error === "string" ? d.error : "failed"));
      }
    };
    addEventListener("message", onMessage);
    send();
  });
}

/**
 * A token ask that a host wanting the person first (login_required, consent_required) doesn't end: `connect` asks the
 * shell to connect that host ("Connect <host>"), and once it says it did, `again` asks once more. Any other refusal, a
 * connect that didn't happen, or a second refusal is the caller's.
 */
export async function withConnect<T>(first: () => Promise<T>, connect: () => Promise<boolean>, again: () => Promise<T>): Promise<T> {
  // Twice at most: a host this Alto couldn't reach (no_broker), then the sign-in it wants once it's reached.
  // The same refusal after connecting surfaces: it doesn't loop.
  let ask = first;
  const connected = new Set<string>();
  for (;;) {
    try {
      return await ask();
    } catch (e) {
      const connectable = e instanceof DbatError && (e.code === "login_required" || e.code === "consent_required" || e.code === "no_broker");
      if (!connectable || connected.has(e.code) || connected.size >= 2 || !(await connect())) throw e;
      connected.add(e.code);
      ask = again;
    }
  }
}

/**
 * Alto's controls on the backend, which only go through the shell (it answers them, or refuses them, itself): the
 * app's files (/actors, /trash), one file's info, people, room and upgrade, and every call only the shell makes
 * (shellOnlyCall). Everything else is the app's own data.
 */
export function controlCall(path: string, method: string): boolean {
  return (
    shellOnlyCall(path, method) ||
    /^\/actors(?:[/?]|$)/.test(path) ||
    /^\/actor\/[^/?]+\/_(?:info|members|profiles|upgrade|invite|join)(?:[/?]|$)/.test(path)
  );
}

// ---- The app's own calls to its backend on the host, with its token (backend.fetch())

/** Where the host serves app backends to an app's own calls (workers/dashboard/app-direct.ts). */
const BACKEND_BASE = "/api/cloud/app/v1";

/** The URL a backend path goes to on `host`, or undefined if it leaves the backend's paths (dot segments, %2e resolved). */
export function backendUrlAt(host: string, path: unknown): URL | undefined {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.length > 4096 || /[\\\u0000-\u001f]/.test(path)) return undefined;
  let url: URL;
  try {
    url = new URL(BACKEND_BASE + path, host);
  } catch {
    return undefined;
  }
  return url.origin === new URL(host).origin && url.pathname.startsWith(`${BACKEND_BASE}/`) ? url : undefined;
}

/** Whether a file is on the host that runs the shell: an Alto cloud file, one on this device, or none. */
export const onShellHost = (actor: string | undefined): boolean => {
  const named = parseLiveWorkerId(actor)?.host;
  return !named || named === CLOUD;
};

/**
 * The host an app's own calls go to (backend.fetch()), from the file this frame was opened on, never from the host the
 * page names: a file names its host, as its address does (its id is "<host>-<Class>-<key>"). A file in the Alto cloud
 * ("cloud-…"), one on this device, or none lives on the host that runs the shell: the origin the browser says framed this
 * page (`framedBy`), which the page can't choose. A lying page can only hand the app another file, on its own host.
 */
export function fileHost(actor: string | undefined, framedBy: string | undefined): string | undefined {
  const named = parseLiveWorkerId(actor)?.host;
  if (!named || named === CLOUD) return hostOrigin(framedBy);
  return hostOrigin(`${loopback(named.replace(/:\d+$/, "")) ? "http" : "https"}://${named}`);
}

/** Where one of an app's own calls goes: the host's origin, and what names it to the shell (`to`). */
export interface CallTarget {
  /** The LiveWorker id the path names, "server" for the app's server (/server/…, /whoami), or "site" on a site. */
  to: string;
  host: string;
}

/**
 * Where an app's own call goes, by what it reaches, never by the frame it runs in: a file's routes (/actor/<id>/…) go
 * to the host that file is on (fileHost: one on another host goes there, a cloud file to the shell's own host), and
 * the app's server (/server/…, /whoami), which lives in Alto's cloud, to the shell's own host. On a site
 * (@alto-os/shell), which opens no file, everything goes to the site's host. Undefined when there is none to go to.
 */
export function callTarget(h: { site?: true; dbat?: { host: string } }, path: string, framedBy: string | undefined): CallTarget | undefined {
  if (h.site) {
    const host = hostOrigin(h.dbat?.host);
    return host ? { to: "site", host } : undefined;
  }
  const id = /^\/actor\/([^/?#]+)/.exec(path)?.[1];
  let actor: string | undefined;
  if (id !== undefined) {
    try {
      actor = decodeURIComponent(id);
    } catch {
      return undefined;
    }
  }
  const host = fileHost(actor, framedBy);
  return host ? { to: actor ?? "server", host } : undefined;
}

/**
 * Whether `broker` (where the shell says the target's token comes from) is on the target's host: refused when it is
 * elsewhere ("wrong-host"), so a token goes only to the host that minted it; undefined when there is no broker.
 */
export function directHost(target: CallTarget, broker: { host: string } | undefined): { host: string } | { refused: "wrong-host" } | undefined {
  const named = hostOrigin(broker?.host);
  if (!named) return undefined;
  return named === target.host ? { host: target.host } : { refused: "wrong-host" };
}

export interface DirectBackend {
  /** The host's origin: the one the file names (fileHost), and the broker's, whose token this is. */
  host: string;
  /** The app's token (`fresh`: not a kept one). */
  token(fresh: boolean): Promise<string>;
  /** The build the cloud runs for this app (x-alto-client-hash), held by it first; `again`: it lost it. Undefined: none known. */
  build(again: boolean): Promise<string | undefined>;
  version: string;
  buildNumber?: number;
  /**
   * "viewer": this frame is a file another app shows (alto.embedFile), read-only: each call says so, and the host runs
   * it as a viewer at most (x-alto-role-cap, or alto_cap on a socket, which carries no headers).
   */
  cap?: "viewer";
}

/** The subprotocol a socket's token rides in, and the one the host answers when the app named none (routing.ts). */
const BEARER_PROTOCOL = "alto.bearer.";
const APP_PROTOCOL = "alto";
/** An app's own subprotocol: a token, not the platform's. */
const OWN_PROTOCOL = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/**
 * A WebSocket to the app's backend, straight from this origin with the app's token: the token in a subprotocol
 * (alto.bearer.<token>), the build as alto_v/alto_b/alto_h, as the shell dials the cloud. Its `protocol` reads ""
 * when the backend chose none (the host then answers "alto").
 */
export async function directSocket(b: DirectBackend, path: string, protocols: readonly string[]): Promise<WebSocket> {
  const url = backendUrlAt(b.host, path);
  if (!url) throw new TypeError(`backend.connect takes a path like "/actor/<id>/x", not ${JSON.stringify(path)}.`);
  const own = protocols.filter((p) => typeof p === "string" && OWN_PROTOCOL.test(p) && !p.startsWith(APP_PROTOCOL));
  if (own.length !== protocols.length) throw new TypeError("backend.connect: subprotocols are tokens, and alto… is the platform's.");
  const [token, hash] = await Promise.all([b.token(false), b.build(false).catch(() => undefined)]);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("alto_v", encodeURIComponent(b.version));
  if (b.buildNumber !== undefined) url.searchParams.set("alto_b", String(b.buildNumber));
  if (hash) url.searchParams.set("alto_h", hash);
  if (b.cap) url.searchParams.set("alto_cap", b.cap);
  const ws = new WebSocket(url, [APP_PROTOCOL, `${BEARER_PROTOCOL}${token}`, ...own]);
  ws.binaryType = "arraybuffer";
  // The platform's subprotocol isn't the app's: it reads as none.
  const native = Object.getOwnPropertyDescriptor(WebSocket.prototype, "protocol")?.get;
  if (native) Object.defineProperty(ws, "protocol", { get: () => (native.call(ws) === APP_PROTOCOL ? "" : native.call(ws)) });
  return ws;
}

/**
 * One call to the app's backend, straight from this origin with the app's token: the shell never sees it. Once more with a
 * new token when the host refused the token, and once more after the shell put the build in the cloud again when the
 * host said it lost it. `body` is bytes, so it can go twice.
 */
/** `own` with what the host reads of who calls: the app's token, and the build it runs. */
export function directHeaders(b: Pick<DirectBackend, "version" | "buildNumber" | "cap">, own: Headers, token: string, hash: string | undefined): Headers {
  const h = new Headers(own);
  h.set("authorization", `Bearer ${token}`);
  h.set("x-alto-client-version", encodeURIComponent(b.version));
  if (b.buildNumber !== undefined) h.set("x-alto-client-build", String(b.buildNumber));
  if (hash) h.set("x-alto-client-hash", hash);
  if (b.cap) h.set("x-alto-role-cap", b.cap);
  return h;
}

export async function directFetch(b: DirectBackend, path: string, init: { method: string; headers: Headers; body?: ArrayBuffer; signal?: AbortSignal | null }): Promise<Response> {
  const url = backendUrlAt(b.host, path);
  if (!url) throw new TypeError(`backend.fetch takes a path like "/actor/<id>/x", not ${JSON.stringify(path)}.`);
  const go = async (fresh: boolean, again: boolean) => {
    const [token, hash] = await Promise.all([b.token(fresh), b.build(again).catch((e: unknown) => (again ? Promise.reject(e) : undefined))]);
    return fetch(url, { method: init.method, headers: directHeaders(b, init.headers, token, hash), body: init.body, signal: init.signal ?? null, mode: "cors", credentials: "omit", cache: "no-store", redirect: "manual" });
  };
  const errorOf = async (res: Response) => ((await res.clone().json().catch(() => null)) as { error?: unknown } | null)?.error;
  let res = await go(false, false);
  if (res.status === 401 && (await errorOf(res)) === "bad-token") res = await go(true, false);
  if (res.status === 409 && (await errorOf(res)) === "bundle-unknown") res = await go(false, true);
  return res;
}
