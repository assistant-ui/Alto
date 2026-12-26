// One resource of the person's Alto account at /api/cloud/<prefix> (their AI, their connections): its calls, and its
// summary, read once per page and again when asked, with listeners for each new read. Null signed out, or when the
// read failed: a failed read isn't kept, so the next ask (after RETRY_MS, so a burst of asks is one read) tries again.
import { DOUBT_MS } from "../../../cloud/decided";
import { loadAccount } from "./cloud";
import { answered, answeredJson, type Again } from "./cloud-refusal";

export const signedIn = async (): Promise<boolean> => (await loadAccount()).status === "signed-in";

const RETRY_MS = 3_000;

const made = new Set<string>();
/** Whether the code of the resource at `prefix` has loaded in this page, whoever asked for it. */
export const resourceLoaded = (prefix: string): boolean => made.has(prefix);

const DEVICE = "alto:device";
let device: string | undefined;
/**
 * This browser, to the account and the cloud alone: it orders one device's decisions by their clicks
 * (workers/cloud/decided.ts), and tells a draft only it ever opened (app-runner.ts #blank). Whatever keeps it there is
 * named in the privacy policy (explore/legal/privacy.md), with how long, or isn't kept.
 */
export function deviceId(): string {
  try {
    device = localStorage.getItem(DEVICE) ?? device;
    if (!device) localStorage.setItem(DEVICE, (device = crypto.randomUUID()));
  } catch {
    device ??= crypto.randomUUID();
  }
  return device;
}

/** When a decision was made on this device: the click's time, and its place among this device's (decisions.ts). */
export interface Clicked {
  at: number;
  seq: number;
}
/** A PUT of a decision made under account `as`: its age now, on this device's clock, however often it was tried. */
export const decisionPut = (path: string, body: unknown, as: string, { at, seq }: Clicked): [path: string, init: RequestInit] => [
  `${path}?${new URLSearchParams({ as, at: String(at), now: String(Date.now()), device: deviceId(), seq: String(seq) })}`,
  { method: "PUT", body: JSON.stringify(body), signal: AbortSignal.timeout(DOUBT_MS) },
];

export function accountResource<T>(prefix: string) {
  made.add(prefix);
  const send = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`/api/cloud/${prefix}${path}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: init.body ? { "content-type": "application/json" } : undefined,
    });
  let cached: T | null | undefined;
  let failedAt = 0;
  const listeners = new Set<() => void>();
  return {
    /** A call there: its JSON, or a RefusalError in Alto's words (cloud-refusal.ts). Nothing here hands out a bare fetch. */
    call: <A = unknown>(again: Again, path: string, init?: RequestInit): Promise<A> => answeredJson<A>(again, send(path, init)),
    /** call(), with the ok answer's body still to read. */
    open: (again: Again, path: string, init?: RequestInit): Promise<Response> => answered(again, send(path, init)),
    onChanged(fn: () => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Changes the kept answer to match a write the account took, so it shows before (or without) the next read. */
    patch(fn: (t: T) => void): void {
      if (!cached) return;
      fn(cached);
      listeners.forEach((f) => f());
    },
    async load(force = false): Promise<T | null> {
      if (cached !== undefined && !force) return cached;
      const account = await loadAccount();
      // The sign-in itself out of reach: nobody's answer, so nothing kept.
      if (account.status === "unavailable" && account.unreachable) return null;
      if (account.status !== "signed-in") return (cached = null);
      if (!force && Date.now() - failedAt < RETRY_MS) return null;
      const res = await send("").catch(() => undefined);
      const body = res?.ok ? ((await res.json().catch(() => undefined)) as T | undefined) : undefined;
      // Failed: not kept, and no listener told (each would read again, and again). A forced read's old answer is
      // dropped too: it was forced because it may be stale.
      if (body === undefined) {
        failedAt = Date.now();
        if (force) cached = undefined;
        return null;
      }
      cached = body;
      listeners.forEach((fn) => fn());
      return cached;
    },
  };
}
