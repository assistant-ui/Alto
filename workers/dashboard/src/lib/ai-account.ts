// The user's AI in their appOS account (workers/cloud/ai-account.ts), when signed
// in: one AI key, saved in Settings and synced there encrypted, and each
// app's grant and spend limit. Signed in, the shell's own AI calls go
// through the cloud too (cloudModel), so both paths spend one key against
// one limit per app; signed out, the shell calls the provider with the key
// on this device and meters locally (src/lib/ai-budget.ts).
import { loadAccount } from "./cloud";
import { allGrants, grantsOf, onPermissionsChanged } from "./permissions";
import { allLimits, limitOf, onBudgetChanged } from "./ai-budget";
import { loadAiSettings } from "./capabilities/settings";
import { CapabilityError } from "./capabilities/errors";
import type { SpendLimit } from "./ai-spend";
import type { ShellModel } from "./capabilities/ai";

export interface CloudPolicy {
  allowed: boolean;
  limit: SpendLimit;
}

export interface CloudAi {
  key: { saved: boolean; hint?: string };
  /** Per app DID: its policy there (null: never asked) and today's spend in micro-dollars. */
  apps: Record<string, { policy: CloudPolicy | null; spent: number }>;
}

const signedIn = async () => (await loadAccount()).status === "signed-in";

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`/api/cloud/ai${path}`, {
    credentials: "same-origin",
    cache: "no-store",
    ...init,
    headers: init.body ? { "content-type": "application/json" } : undefined,
  });
}

async function failure(res: Response): Promise<{ code: string; message: string }> {
  const body = (await res.json().catch(() => null)) as { error?: string | { code?: string; message?: string }; message?: string } | null;
  if (typeof body?.error === "object") return { code: body.error.code ?? "provider", message: body.error.message ?? `The cloud answered ${res.status}.` };
  return { code: body?.error ?? "unavailable", message: body?.message ?? `The cloud answered ${res.status}.` };
}

let cached: CloudAi | null | undefined;
const listeners = new Set<() => void>();
export function onCloudAiChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const changed = () => listeners.forEach((fn) => fn());

/** The account's AI: key saved?, policies and spend today. Null signed out. */
export async function loadCloudAi(force = false): Promise<CloudAi | null> {
  if (cached !== undefined && !force) return cached;
  if (!(await signedIn())) return (cached = null);
  const res = await call("").catch(() => undefined);
  cached = res?.ok ? ((await res.json()) as CloudAi) : null;
  changed();
  return cached;
}

/** Saves the key in the account (encrypted there). Throws the cloud's refusal. */
export async function saveCloudKey(key: string): Promise<void> {
  const res = await call("/key", { method: "PUT", body: JSON.stringify({ key }) });
  if (!res.ok) throw new Error((await failure(res)).message);
  await loadCloudAi(true);
}

export async function removeCloudKey(): Promise<void> {
  await call("/key", { method: "DELETE" });
  await loadCloudAi(true);
}

/** An app's policy as this shell holds it: its grant and limit; null when it never asked. */
async function localPolicy(did: string): Promise<CloudPolicy | null> {
  const grant = (await grantsOf(did)).ai;
  if (!grant) return null;
  return { allowed: grant === "granted", limit: await limitOf(did) };
}

// Changes made here that haven't reached the account yet. Each is the app, an id of its own, and whose account it is
// for. They're kept in this page and, when it can, on this device (localStorage, so a reload or another tab sends
// them), and each is sent on its own until the account takes it: one the account refuses for good (a 4xx: not an id it
// knows) is dropped, and can't hold up the others. A send reads the app's answer as it is then.
interface Pending {
  did: string;
  id: string;
  /** The account it's for; unset when the sign-in couldn't be read when it was made (the next one read takes it). */
  user?: string;
}
const PENDING = "appos-ai-pending";
const RETRY_MS = [5_000, 15_000, 60_000, 300_000];
let queue: Pending[] = [];
/** Whether the device's copy can be written (reads can work where writes are refused: then it's stale). */
let stored = true;
let retries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;

/** The queue: the device's copy when there is one (another tab may have changed it), else this page's. */
function readQueue(): Pending[] {
  if (!stored) return queue;
  try {
    const v: unknown = JSON.parse(localStorage.getItem(PENDING) ?? "[]");
    if (Array.isArray(v)) queue = v.filter((p): p is Pending => !!p && typeof p.did === "string" && typeof p.id === "string");
  } catch {
    // No storage here: this page's queue is the queue.
  }
  return queue;
}

function writeQueue(next: Pending[]) {
  queue = next;
  try {
    if (next.length) localStorage.setItem(PENDING, JSON.stringify(next));
    else localStorage.removeItem(PENDING);
  } catch {
    // No storage here: kept in this page from now on.
    stored = false;
  }
}

/** One retry at a time: sends that fail together back off once. */
function retryLater() {
  if (retryTimer) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void pushPending();
  }, RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)]);
}

/** Who the account is now: a user, "signed-out" (no account to send to), or undefined (can't tell just now). */
async function accountNow(): Promise<string | "signed-out" | undefined> {
  const a = await loadAccount();
  if (a.status === "signed-in") return a.user.id;
  if (a.status === "signed-out" || (a.status === "unavailable" && !a.unreachable)) return "signed-out";
  return undefined;
}

/** Queues these apps' changes (each replaces one queued for the same app and account) and sends what's queued. */
async function queueChanges(dids: string[]): Promise<void> {
  const user = await accountNow();
  if (user === "signed-out") return;
  const fresh = dids.map((did) => ({ did, id: crypto.randomUUID(), ...(user ? { user } : {}) }));
  writeQueue([...readQueue().filter((p) => !fresh.some((f) => f.did === p.did && f.user === p.user)), ...fresh]);
  await pushPending();
}

/** Sends every queued change for the account signed in now, each on its own. */
async function pushPending(): Promise<void> {
  const user = await accountNow();
  if (user === undefined) return retryLater();
  if (user === "signed-out") return;
  // Another person's changes are never sent to this account; a change made while the sign-in was unreadable is this one's.
  writeQueue(readQueue().filter((p) => !p.user || p.user === user).map((p) => ({ ...p, user })));
  const outcomes = await Promise.all(queue.map((p) => sendOne(p)));
  if (outcomes.includes("again")) retryLater();
  else retries = 0;
  if (outcomes.includes("landed")) await loadCloudAi(true);
}

async function sendOne(p: Pending): Promise<"landed" | "again" | "dropped"> {
  const res = await call("/apps", { method: "PUT", body: JSON.stringify({ [p.did]: await localPolicy(p.did) }) }).catch(() => undefined);
  const permanent = !!res && res.status >= 400 && res.status < 500 && ![401, 403, 408, 429].includes(res.status);
  if (!res || (!res.ok && !permanent)) return "again";
  if (permanent) console.warn("[ai] the account refused an app's AI answer for good", p.did, res.status);
  // Done with it, unless a newer change for the app was queued meanwhile (here or in another tab).
  writeQueue(readQueue().filter((q) => q.id !== p.id));
  return permanent ? "dropped" : "landed";
}

if (typeof window !== "undefined") window.addEventListener("online", () => void pushPending());

/**
 * Sends these apps' grants and limits to the account, as they change here (null: forget, after a Reset): queued, and
 * sent until each lands. With no list (`known`: the account's apps), the page-load sync: only answers this device
 * holds for apps the account has none for. Loading a page changes nothing, so it neither erases (null) nor
 * overwrites what another device decided.
 */
export async function pushPolicies(dids?: string[], known?: CloudAi["apps"]): Promise<void> {
  if (dids) return queueChanges(dids);
  if (!(await signedIn())) return;
  const answers: [string, CloudPolicy][] = [];
  for (const did of new Set([...Object.keys(await allGrants()), ...Object.keys(await allLimits())])) {
    if (known?.[did]?.policy) continue;
    const policy = await localPolicy(did);
    if (policy) answers.push([did, policy]);
  }
  // One send per app, so one the account refuses refuses only its own.
  const sent = await Promise.all(answers.map(([did, policy]) => call("/apps", { method: "PUT", body: JSON.stringify({ [did]: policy }) }).then((r) => r.ok, () => false)));
  if (sent.includes(true)) await loadCloudAi(true);
}

/**
 * Once per page, signed in: the key on this device goes to the account if
 * the account has none, and each app's grant and limit go there if the account has none for it.
 */
let synced: Promise<void> | undefined;
export function syncAi(): Promise<void> {
  synced ??= (async () => {
    // Changes from here that never landed go first, as changes (they may overwrite), whatever else fails below.
    await pushPending();
    const cloud = await loadCloudAi(true);
    if (!cloud) return;
    const local = (await loadAiSettings()).anthropicKey;
    if (local && !cloud.key.saved) await saveCloudKey(local).catch(() => {});
    // Then the answers the account lacks.
    await pushPolicies(undefined, cloud.apps);
  })().catch(() => {});
  return synced;
}

// Grant and limit changes reach the account as they happen.
onPermissionsChanged((did, cap) => {
  if (cap === "ai") void pushPolicies([did]);
});
onBudgetChanged((did, what) => {
  // A limit set before the grant (the prompt sets both) goes with the grant.
  if (what === "limit") void grantsOf(did).then((g) => g.ai && pushPolicies([did]));
});

const CODES: Record<string, CapabilityError["code"]> = {
  "no-key": "not-configured",
  "bad-key": "not-configured",
  denied: "denied",
  ask: "denied",
  "over-limit": "over-limit",
  "rate-limited": "rate-limited",
  "bad-request": "bad-request",
  invalid_request_error: "bad-request",
};

/** SSE `data:` lines to stream parts. */
function parseSse(body: ReadableStream<Uint8Array>): ReadableStream<Record<string, unknown>> {
  const dec = new TextDecoder();
  let buf = "";
  return body.pipeThrough(
    new TransformStream<Uint8Array, Record<string, unknown>>({
      transform(chunk, controller) {
        buf += dec.decode(chunk, { stream: true });
        let at: number;
        while ((at = buf.indexOf("\n\n")) >= 0) {
          const event = buf.slice(0, at);
          buf = buf.slice(at + 2);
          for (const line of event.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            const part = JSON.parse(line.slice(6)) as Record<string, unknown>;
            controller.enqueue(part.type === "error" ? { type: "error", error: { message: String(part.error) } } : part);
          }
        }
      },
    }),
  );
}

/**
 * A model served by the account: the cloud calls the provider with the
 * user's key, within this app's limit, and meters it. A first refusal that
 * this shell can fix (the key or the grant not synced yet) syncs and retries.
 */
export function cloudModel(did: string, hint: string | undefined): ShellModel {
  return {
    async doStream(options) {
      const { abortSignal, ...rest } = options as { abortSignal?: AbortSignal };
      const send = () =>
        call("/call", { method: "POST", body: JSON.stringify({ app: did, model: hint, options: rest }), signal: abortSignal });
      let res = await send();
      if (!res.ok) {
        let err = await failure(res);
        const local = (await loadAiSettings()).anthropicKey;
        const fixable = (err.code === "no-key" && local) || (err.code === "ask" && (await localPolicy(did)));
        if (fixable) {
          if (err.code === "no-key") await saveCloudKey(local!);
          else await pushPolicies([did]);
          res = await send();
          if (!res.ok) err = await failure(res);
        }
        if (!res.ok) throw new CapabilityError(CODES[err.code] ?? "provider", err.message);
      }
      return { stream: parseSse(res.body!) };
    },
  };
}
