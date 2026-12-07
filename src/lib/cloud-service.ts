// A service the person connects once in their appOS account (GitHub, their Atmosphere account): the shell's side of
// its cloud routes under /api/cloud/<name>, the summary it keeps (configured?, connected as whom, each app's decision)
// and who listens for it to change. src/lib/github-account.ts and src/lib/atproto-account.ts are the two.
import { loadAccount } from "./cloud";

/** A call appOS won't make, with the service's code ("not-connected", "ask", "scope", …). */
export class ServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const signedIn = async () => (await loadAccount()).status === "signed-in";

export function cloudService<Summary>(name: string) {
  const call = (path: string, init: RequestInit & { contentType?: string } = {}): Promise<Response> => {
    const { contentType, ...rest } = init;
    return fetch(`/api/cloud/${name}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...rest,
      headers: rest.body ? { "content-type": contentType ?? "application/json" } : undefined,
    });
  };
  const failure = async (res: Response): Promise<ServiceError> => {
    const body = (await res.json().catch(() => null)) as { error?: string; message?: string } | null;
    return new ServiceError(body?.error ?? "unavailable", body?.message ?? `The cloud answered ${res.status}.`);
  };
  let cached: Summary | null | undefined;
  const listeners = new Set<() => void>();
  /** The account's summary of the service. Null signed out. */
  const load = async (force = false): Promise<Summary | null> => {
    if (cached !== undefined && !force) return cached;
    if (!(await signedIn())) return (cached = null);
    const res = await call("").catch(() => undefined);
    cached = res?.ok ? ((await res.json()) as Summary) : null;
    listeners.forEach((fn) => fn());
    return cached;
  };
  const onChanged = (fn: () => void): (() => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };
  /** Sends app decisions to the account; null forgets one (ask again). */
  const pushPolicy = async (did: string, policy: unknown) => {
    if (!(await signedIn())) return;
    const res = await call("/apps", { method: "PUT", body: JSON.stringify({ [did]: policy }) }).catch(() => undefined);
    if (res?.ok) await load(true);
  };
  return { call, failure, load, onChanged, pushPolicy };
}
