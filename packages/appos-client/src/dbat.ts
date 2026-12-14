// DBAT's requester side (workers/dashboard/dbat.ts in appOS): an app asks its host's broker, a frame of the host's that
// its shell shows beside it, for a token of its own, window to window, so the shell never holds it. The shell only
// says where the broker is (its frame name) and the host's origin. Both directions name an exact origin: the request
// goes only to a frame on the host's origin, and only an answer from there counts. A shell that points elsewhere can
// only keep the token from coming; it can't read or fake one (the host signs it).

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
  constructor(readonly code: string) {
    super(
      code === "login_required"
        ? "Sign in to your appOS host first."
        : code === "consent_required"
          ? "Let this appOS use your host's account first."
          : code === "wrong_origin"
            ? "The host's broker didn't take this app's origin."
            : code === "timeout"
              ? "The host's broker didn't answer."
              : `The host's broker refused: ${code}.`,
    );
    this.name = "DbatError";
  }
}

const loopback = (host: string) => host === "localhost" || host.endsWith(".localhost") || host === "127.0.0.1" || host === "[::1]";

/** The host's origin as the shell gave it: https (http on this machine), an origin and nothing more. */
export function hostOrigin(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    const u = new URL(raw);
    return u.origin === raw && (u.protocol === "https:" || (u.protocol === "http:" && loopback(u.hostname))) ? raw : undefined;
  } catch {
    return undefined;
  }
}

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
