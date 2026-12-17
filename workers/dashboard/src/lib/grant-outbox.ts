// Signed in, the account is the one copy of each app's AI grant and limit, its GitHub and Atmosphere grants and its
// notifications grant (src/lib/permissions.ts inAccount). Every change to one is an op in this outbox, kept on the device and tagged with
// the account it was made under, and sent in order until the account takes it. What the shell reads is the account's
// answer with that account's waiting ops on top, so a change holds from the moment it's made: a Reset made while an
// earlier upload waits replaces that upload, a limit set before the grant reaches the account goes after it, and No
// limit is a value like any other. An op is sent only to its own account (the cloud checks it, ?as=): one made under
// another person's account waits for them to sign in here again. Every tab shares the list (IndexedDB), one tab sends
// at a time (a Web Lock), and a change in one tab is heard in the others (a BroadcastChannel).
import { META, req, store } from "./db";
import { loadAccount } from "./cloud";
import type { SpendLimit } from "./ai-spend";
import type { AppPolicy } from "./ai-spend";
import type { ConnectionPolicy } from "../../../cloud/connections";
import type { PushPolicy } from "../../../cloud/push";

export type AccountCap = "ai" | "github" | "atproto" | "google" | "notifications";
type Policy = AppPolicy | ConnectionPolicy | PushPolicy;

/**
 * `at`: when the person made the change, on this device's clock. It goes with this device's clock as it is sent, and
 * the cloud compares times only on its own clock: the change's age on this one, taken from the cloud's now
 * (workers/cloud/shell-entry.ts decidedAt). So a clock that runs ahead or behind doesn't change which decision wins.
 */
export type Op = { id: string; account: string; did: string; cap: AccountCap; at?: number; error?: string } & (
  | /** The decision, whole: a yes or no with its limit (AI), scopes (a provider's) or name (notifications). */ { kind: "set"; policy: Policy }
  | /** Forget it: the app asks again. */ { kind: "reset" }
  | /** AI's new daily limit, onto whatever the account then holds. */ { kind: "limit"; limit: SpendLimit }
  | /** A grant made signed out on this device: taken only where the account has none for the app. */ { kind: "upload"; policy: Policy }
);
type NewOp = Op extends infer O ? (O extends Op ? Omit<O, "id" | "account" | "error" | "at"> & { at?: number } : never) : never;

const KEY = "grant-outbox";

export interface AccountView {
  ai: Record<string, AppPolicy>;
  providers: Record<"github" | "atproto" | "google", Record<string, ConnectionPolicy>>;
  notifications: Record<string, PushPolicy>;
}

async function read(): Promise<Op[]> {
  return ((await req((await store("readonly", META)).get(KEY))) as Op[] | undefined) ?? [];
}

/** Changes the list in one transaction (another tab may be sending too). */
async function update(fn: (ops: Op[]) => Op[]): Promise<void> {
  const s = await store("readwrite", META);
  const ops = ((await req(s.get(KEY))) as Op[] | undefined) ?? [];
  await req(s.put(fn(ops), KEY));
}

const listeners = new Set<(did: string, cap: AccountCap) => void>();
/** An op was added, taken, dropped or failed. */
export function onOutboxChanged(fn: (did: string, cap: AccountCap) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = (did: string, cap: AccountCap) => listeners.forEach((fn) => fn(did, cap));
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("appos-grant-outbox") : undefined;
/** Here and in every other tab: the list changed, read it again. */
/** What the account took for an op, if it wrote anything: every tab's kept answer takes it before the op goes. */
type Taken = { policy: Policy | null } | undefined;
const changed = (did: string, cap: AccountCap, added = false, taken?: Taken) => {
  tell(did, cap);
  channel?.postMessage({ did, cap, added, taken });
};
const take = async (did: string, cap: AccountCap, taken: Taken) => {
  if (!taken) return;
  if (cap === "ai") (await import("./ai-account")).takeAiPolicy(did, taken.policy as AppPolicy | null);
  else if (cap === "notifications") (await import("./push")).takePushPolicy(did, taken.policy as PushPolicy | null);
  else (await import("./connections-account")).takePolicy(cap, did, taken.policy as ConnectionPolicy | null);
};
channel?.addEventListener("message", async (e: MessageEvent<{ did: string; cap: AccountCap; added: boolean; taken?: Taken }>) => {
  await take(e.data.did, e.data.cap, e.data.taken);
  tell(e.data.did, e.data.cap);
  // Another tab added one: it sends it itself, but a tab that holds the lock for a while sends it sooner from here.
  if (e.data.added) void flush();
});

/**
 * Adds an op for the signed-in account and starts sending. A whole decision (set, reset) replaces the app's waiting
 * ops for that capability; a limit replaces a waiting limit.
 */
export async function enqueue(account: string, op: NewOp): Promise<void> {
  const full: Op = { at: Date.now(), ...op, id: crypto.randomUUID(), account } as Op;
  await update((ops) => [
    ...ops.filter((o) => !(o.account === account && o.did === op.did && o.cap === op.cap && (op.kind !== "limit" || o.kind === "limit"))),
    full,
  ]);
  changed(op.did, op.cap, true);
  void flush();
}

/** The waiting ops of the signed-in account for an app, by capability: pending, or failed with why (the last try's). */
export async function pendingOf(did: string): Promise<Partial<Record<AccountCap, { error?: string }>>> {
  const account = await loadAccount();
  if (account.status !== "signed-in") return {};
  const out: Partial<Record<AccountCap, { error?: string }>> = {};
  for (const o of await read()) {
    if (o.account !== account.user.id || o.did !== did) continue;
    out[o.cap] = o.error ? { error: o.error } : (out[o.cap] ?? {});
  }
  return out;
}

const apply = (view: AccountView, op: Op) => {
  const into = (op.cap === "ai" ? view.ai : op.cap === "notifications" ? view.notifications : view.providers[op.cap]) as Record<string, Policy>;
  if (op.kind === "set") into[op.did] = op.policy;
  else if (op.kind === "reset") delete into[op.did];
  else if (op.kind === "upload") into[op.did] ??= op.policy;
  else if (op.cap === "ai" && view.ai[op.did]) view.ai[op.did] = { ...view.ai[op.did]!, limit: op.limit };
};

/** The account's grants with its waiting ops on top; undefined signed out or while the account can't be read. */
export async function accountView(force = false): Promise<AccountView | undefined> {
  const account = await loadAccount();
  if (account.status !== "signed-in") return undefined;
  const [{ loadCloudAi }, { loadCloudConnections }, { loadCloudPush }] = await Promise.all([import("./ai-account"), import("./connections-account"), import("./push")]);
  const [ai, conns, push] = await Promise.all([loadCloudAi(force), loadCloudConnections(force), loadCloudPush(force)]);
  if (!ai || !conns) return undefined;
  // Notifications' grants only where the account's pushes read: AI and connections don't wait on them, and an app is
  // asked about notifications only once they read (requestPermission).
  const view: AccountView = { ai: {}, providers: { github: {}, atproto: {}, google: {} }, notifications: { ...push?.apps } };
  for (const [did, a] of Object.entries(ai.apps)) if (a.policy) view.ai[did] = a.policy;
  for (const cap of ["github", "atproto", "google"] as const) Object.assign(view.providers[cap], conns.providers[cap]?.apps ?? {});
  for (const op of await read()) if (op.account === account.user.id) apply(view, op);
  return view;
}

/** Sends one op; resolves, with what the account took, once it has it (or it no longer applies). Throws its refusal. */
async function send(op: Op): Promise<Taken> {
  const [{ loadCloudAi, putAiPolicy }, { loadCloudConnections, pushPolicy }, { loadCloudPush, putPushPolicy }] = await Promise.all([
    import("./ai-account"),
    import("./connections-account"),
    import("./push"),
  ]);
  const put = async (policy: Policy | null): Promise<Taken> => {
    // The account answers the decision that stands: this one, or a later one made elsewhere, which this tab and the
    // others take in its place.
    const stands =
      op.cap === "ai"
        ? await putAiPolicy(op.did, policy as AppPolicy | null, op.account, op.at)
        : op.cap === "notifications"
          ? await putPushPolicy(op.did, policy as PushPolicy | null, op.account, op.at)
          : await pushPolicy(op.cap, op.did, policy as ConnectionPolicy | null, op.account, op.at);
    return { policy: stands };
  };
  const held = async (): Promise<Policy | null | undefined> => {
    if (op.cap === "ai") {
      const ai = await loadCloudAi(true);
      if (!ai) throw new Error("Couldn't reach your account.");
      return ai.apps[op.did]?.policy;
    }
    if (op.cap === "notifications") {
      const push = await loadCloudPush(true);
      if (!push) throw new Error("Couldn't reach your account.");
      return push.apps[op.did];
    }
    const conns = await loadCloudConnections(true);
    if (!conns) throw new Error("Couldn't reach your account.");
    return conns.providers[op.cap]?.apps[op.did];
  };
  if (op.kind === "set") return put(op.policy);
  if (op.kind === "reset") return put(null);
  if (op.kind === "upload") return (await held()) ? undefined : put(op.policy);
  // A limit with no grant in the account: the grant was Reset (here, its op went first, or on another device), so
  // there's nothing for it to limit.
  const policy = (await held()) as AppPolicy | undefined;
  return policy ? put({ ...policy, limit: op.limit }) : undefined;
}

const RETRY_MS = [2_000, 10_000, 30_000, 120_000];
let tries = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

/** Runs fn as the one tab sending (navigator.locks); where there are no locks, as this tab alone. */
const alone = (fn: () => Promise<void>): Promise<void> => (navigator.locks ? navigator.locks.request("appos-grant-outbox", fn) : fn());

/**
 * Sends the signed-in account's ops, oldest first. Order holds within one app and capability: a refused op holds back
 * the later ops of its app and capability only, and is kept with why and tried again later. A refusal that another
 * person is signed in now keeps it, and reads the sign-in again.
 */
let again = false;
export function flush(): Promise<void> {
  // Asked while a pass runs: one more pass after it, so an op added just as it ended isn't left waiting.
  if (running) {
    again = true;
    return running;
  }
  running = alone(async () => {
    const account = await loadAccount();
    if (account.status !== "signed-in") return;
    const held = new Set<string>();
    let failed = false;
    for (;;) {
      // Read again each time: another tab may have added, replaced or sent ops meanwhile.
      const op = (await read()).find((o) => o.account === account.user.id && !held.has(`${o.did} ${o.cap}`));
      if (!op) break;
      let taken: Taken;
      try {
        taken = await send(op);
      } catch (e) {
        const error = e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : String(e);
        await update((ops) => ops.map((o) => (o.id === op.id ? { ...o, error } : o)));
        changed(op.did, op.cap);
        held.add(`${op.did} ${op.cap}`);
        failed = true;
        if ((e as { code?: unknown }).code === "other-user") {
          void loadAccount(true);
          break;
        }
        continue;
      }
      // This tab's kept answer already has it (putAiPolicy, pushPolicy); the other tabs' take it from the message, sent
      // before the op goes, so no tab shows it undone.
      channel?.postMessage({ did: op.did, cap: op.cap, added: false, taken });
      await update((ops) => ops.filter((o) => o.id !== op.id));
      changed(op.did, op.cap);
    }
    clearTimeout(timer);
    if (failed) timer = setTimeout(() => void flush(), RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    else tries = 0;
  }).finally(() => {
    running = undefined;
    if (again) {
      again = false;
      void flush();
    }
  });
  return running;
}
if (typeof window !== "undefined") {
  window.addEventListener("online", () => void flush());
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void flush();
  });
}
