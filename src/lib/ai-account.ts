// The user's AI in their appOS account (cloud/ai-account.ts), when signed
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

/** Sends these apps' grants and limits (or every app's) to the account. */
export async function pushPolicies(dids?: string[]): Promise<void> {
  if (!(await signedIn())) return;
  const list = dids ?? [...new Set([...Object.keys(await allGrants()), ...Object.keys(await allLimits())])];
  if (!list.length) return;
  const body: Record<string, CloudPolicy | null> = {};
  for (const did of list) body[did] = await localPolicy(did);
  const res = await call("/apps", { method: "PUT", body: JSON.stringify(body) }).catch(() => undefined);
  if (res?.ok) await loadCloudAi(true);
}

/**
 * Once per page, signed in: the key on this device goes to the account if
 * the account has none, and every app's grant and limit go there.
 */
let synced: Promise<void> | undefined;
export function syncAi(): Promise<void> {
  synced ??= (async () => {
    const cloud = await loadCloudAi(true);
    if (!cloud) return;
    const local = (await loadAiSettings()).anthropicKey;
    if (local && !cloud.key.saved) await saveCloudKey(local).catch(() => {});
    await pushPolicies();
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
