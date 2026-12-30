// Signed in, the account is the one copy of each app's AI grant and limit, its GitHub and Atmosphere grants and its
// notifications grant (src/runtime/permissions/permissions.ts inAccount). Every change to one is an op in this outbox, kept on the device and tagged with
// the account it was made under, and sent in order until the account takes it. What the shell reads is the account's
// answer with that account's waiting ops on top, so a change holds from the moment it's made: a Reset made while an
// earlier upload waits replaces that upload, a limit set before the grant reaches the account goes after it, and No
// limit is a value like any other. An op is sent only to its own account (the cloud checks it, ?as=): one made under
// another person's account waits for them to sign in here again. Every tab shares the list (IndexedDB), one tab sends
// at a time (a Web Lock), and a change in one tab is heard in the others (a BroadcastChannel).
import { META, committed, req, store } from "../../platform/storage/db";
import { loadAccount } from "../../account/session";
import { DEFAULT_LIMIT, type SpendLimit, type AiDecision, type AppPolicy } from "../../../../../packages/ai/src/limits";
import type { ConnectionPolicy } from "../../../../cloud/integrations/connections/connections";
import type { PushPolicy } from "../../../../cloud/push";
import { resourceLoaded, type Clicked } from "../../account/account-resource";
import { background } from "../../platform/browser/stale-chunks";
import type { PERMISSIONS } from "../../../../../packages/app-bundle/src/swbn/permissions";

type Rows = typeof PERMISSIONS;
/** The permissions whose answers the account keeps. */
export type AccountCap = { [K in keyof Rows]: Rows[K] extends { kept: "account" } ? K : never }[keyof Rows];
type Policy = AiDecision | ConnectionPolicy | PushPolicy;

/**
 * `at`: when the person made the change, on this device's clock. It goes with this device's clock as it is sent, and
 * the cloud compares times only on its own clock: the change's age on this one, taken from the cloud's now
 * by `decidedAt`. So a clock that runs ahead or behind doesn't change which decision wins.
 * `error`: why the last try failed; `refused`: the account answered it with a no, rather than being out of reach.
 */
export type Op = { id: string; account: string; did: string; cap: AccountCap; at?: number; /** Its place among this device's decisions. */ seq?: number; error?: string; refused?: boolean } & (
  | /** The decision, whole: a yes or no with its limit (AI), scopes (a provider's) or name (notifications). */ { kind: "set"; policy: Policy }
  | /** Forget it: the app asks again. */ { kind: "reset" }
  | /** AI's new daily limit, onto whatever the account then holds. */ { kind: "limit"; limit: SpendLimit }
  | /** A grant made signed out on this device: taken only where the account has none for the app. */ { kind: "upload"; policy: Policy }
);
type NewOp = Op extends infer O ? (O extends Op ? Omit<O, "id" | "account" | "error" | "refused" | "at" | "seq"> & Clicked : never) : never;

const KEY = "grant-outbox";

/** An answer the account may have and that couldn't be read now: neither a yes, a no, nor none. */
export type Unread = "unread";
/** One capability's grants in the account, with this device's waiting changes: what the person decided here is known whether or not the account reads. */
export interface Answers<P> {
  /** The app's: its policy, undefined for none, or "unread". */
  of(did: string): P | undefined | Unread;
  /** Every app's that is known. */
  known: [did: string, policy: P][];
  /** Whether the account's own could be read. */
  read: boolean;
}
export interface AccountView {
  /** An app's limit is "unread" where a decision without one waits and the account's can't be read. */
  ai: Answers<{ allowed: boolean; limit: SpendLimit | Unread }>;
  github: Answers<ConnectionPolicy>;
  atproto: Answers<ConnectionPolicy>;
  notifications: Answers<PushPolicy>;
  /** An app's AI limit: undefined where the account has none for it. */
  limitOf(did: string): SpendLimit | undefined | Unread;
}

/** The account last signed in on this device (permissions.ts moveSignedOutGrants writes it): whose decision one made while the sign-in can't be read is. */
export const LAST_ACCOUNT_KEY = "permission-last-account";
/** Whose account answers now: undefined for nobody's (signed out, or no sign-in here); `reached` false while the sign-in can't be read. */
export async function whose(): Promise<{ id?: string; reached: boolean } | undefined> {
  const account = await loadAccount();
  if (account.status === "signed-in") return { id: account.user.id, reached: true };
  if (account.status !== "unavailable" || !account.unreachable) return undefined;
  return { id: (await req((await store("readonly", META)).get(LAST_ACCOUNT_KEY))) as string | undefined, reached: false };
}

async function read(): Promise<Op[]> {
  return ((await req((await store("readonly", META)).get(KEY))) as Op[] | undefined) ?? [];
}

/** Changes the list in one transaction (another tab may be sending too). */
async function update(fn: (ops: Op[]) => Op[]): Promise<void> {
  const s = await store("readwrite", META);
  const ops = ((await req(s.get(KEY))) as Op[] | undefined) ?? [];
  await committed(s.put(fn(ops), KEY));
}

const listeners = new Set<(did: string, cap: AccountCap) => void>();
/** An op was added, taken, dropped or failed. */
export function onOutboxChanged(fn: (did: string, cap: AccountCap) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = (did: string, cap: AccountCap) => listeners.forEach((fn) => fn(did, cap));
const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("alto-grant-outbox") : undefined;
/** What the account took for an op, if it wrote anything: every tab's kept answer takes it before the op goes. */
type Taken = { policy: Policy | null; /** The account that took it. */ as: string } | undefined;
/** Here and in every other tab: the list changed, read it again. With `added`, the others try to send it too. */
const changed = (did: string, cap: AccountCap, added = false, taken?: Taken) => {
  tell(did, cap);
  channel?.postMessage({ did, cap, added, taken });
};

/** What an answer from the account holds; one that couldn't be read throws. */
const reached = <T>(answer: T | null | undefined): T => {
  if (!answer) throw new Error("Couldn't reach your account.");
  return answer;
};
/**
 * The account's part for a capability: `take` puts a policy the account took into this tab's kept answer, `put` sends
 * one and answers the one that stands, `held` reads the account's. Loads that capability's code alone, so one whose
 * file is missing for a moment never holds up another.
 */
async function accountPart(cap: AccountCap): Promise<{
  take(did: string, policy: Policy | null, as: string): void;
  put(did: string, policy: Policy | { limit: SpendLimit } | null, as: string, clicked: Clicked): Promise<Policy | null>;
  held(did: string): Promise<Policy | null | undefined>;
}> {
  if (cap === "ai") {
    const m = await import("../capabilities/ai-account");
    return {
      take: (did, policy, as) => m.takeAiPolicy(as, did, policy as AppPolicy | null),
      put: (did, policy, as, clicked) => m.putAiPolicy(did, policy as AiDecision | { limit: SpendLimit } | null, as, clicked),
      held: async (did) => reached(await m.loadCloudAi(true)).apps[did]?.policy,
    };
  }
  if (cap === "notifications") {
    const m = await import("../capabilities/push");
    return {
      take: (did, policy, as) => m.takePushPolicy(as, did, policy as PushPolicy | null),
      put: (did, policy, as, clicked) => m.putPushPolicy(did, policy as PushPolicy | null, as, clicked),
      held: async (did) => reached(await m.loadCloudPush(true)).apps[did],
    };
  }
  // A provider's. A new kind the account keeps gets a part of its own above: takePolicy and pushPolicy take providers alone.
  const m = await import("../../account/connections/connections-account");
  return {
    take: (did, policy, as) => m.takePolicy(as, cap, did, policy as ConnectionPolicy | null),
    put: (did, policy, as, clicked) => m.pushPolicy(cap, did, policy as ConnectionPolicy | null, as, clicked),
    held: async (did) => reached(await m.loadCloudConnections(true)).providers[cap]?.apps[did],
  };
}
const take = async (did: string, cap: AccountCap, taken: Taken) => {
  if (taken) (await accountPart(cap)).take(did, taken.policy, taken.as);
};
channel?.addEventListener("message", async (e: MessageEvent<{ did: string; cap: AccountCap; added: boolean; taken?: Taken }>) => {
  await background(take(e.data.did, e.data.cap, e.data.taken));
  tell(e.data.did, e.data.cap);
  // Another tab added one: it sends it itself, but a tab that holds the lock for a while sends it sooner from here.
  if (e.data.added) void flush();
});

/**
 * Adds an op for the signed-in account and starts sending: a person's come in the order they decided (decisions.ts). A whole decision (set, reset) replaces the app's waiting
 * ops for that capability; a limit replaces a waiting limit.
 */
export async function enqueue(account: string, op: NewOp): Promise<void> {
  const full: Op = { ...op, id: crypto.randomUUID(), account } as Op;
  await update((ops) => {
    const replaced = (o: Op) => o.account === account && o.did === op.did && o.cap === op.cap && (op.kind !== "limit" || o.kind === "limit");
    // An AI decision without a limit has the one its app would by then: what waited to be sent, in order, decides it.
    if (full.kind === "set" && full.cap === "ai" && (full.policy as AiDecision).limit === undefined) {
      let limit: SpendLimit | undefined;
      let none = false;
      for (const o of ops.filter(replaced)) {
        if (o.kind === "reset") [limit, none] = [DEFAULT_LIMIT, true];
        else if (o.kind === "limit") limit = none ? limit : o.limit;
        else if (o.kind === "set") {
          const own = (o.policy as AiDecision).limit;
          // Null is a limit too: No limit.
          [limit, none] = [own === undefined ? limit : own, false];
        }
      }
      if (limit !== undefined) full.policy = { ...full.policy, limit };
    }
    // One made before a later answer that waits already (a signed-out grant's upload) comes too late.
    if (ops.some((o) => replaced(o) && (o.seq ?? o.at ?? 0) > (full.seq ?? 0))) return ops;
    return [...ops.filter((o) => !replaced(o)), full];
  });
  changed(op.did, op.cap, true);
  void flush();
}

/** The waiting ops of the signed-in account for an app, by capability: pending, or failed with why (the last try's). */
export async function pendingOf(did: string): Promise<Partial<Record<AccountCap, { error?: string }>>> {
  const account = await whose();
  const out: Partial<Record<AccountCap, { error?: string }>> = {};
  for (const o of await read()) {
    if (o.account !== account?.id || o.did !== did) continue;
    out[o.cap] = o.error ? { error: o.error } : (out[o.cap] ?? {});
  }
  return out;
}

/** The account's answers for `cap` (null: they couldn't be read) with `ops`, this device's waiting changes, on top. */
function answers<P extends { allowed: boolean }>(cap: AccountCap, apps: Record<string, P> | null | undefined, ops: Op[]): Answers<P> & { limits: Map<string, SpendLimit> } {
  const all = new Map<string, P | undefined>(Object.entries(apps ?? {}));
  const of = (did: string) => (all.has(did) ? all.get(did) : apps ? undefined : "unread");
  /** Limits waiting for an app whose grant isn't known. */
  const limits = new Map<string, SpendLimit>();
  for (const op of ops) {
    if (op.cap !== cap) continue;
    const had = of(op.did);
    if (op.kind === "reset") all.set(op.did, undefined);
    else if (op.kind === "limit") {
      if (had === "unread") limits.set(op.did, op.limit);
      else if (had) all.set(op.did, { ...had, limit: op.limit });
    } else if (op.kind === "set" || had === undefined) {
      const kept = had === "unread" ? "unread" : (had as { limit?: SpendLimit } | undefined)?.limit;
      all.set(op.did, { ...(cap === "ai" && { limit: kept === undefined ? DEFAULT_LIMIT : kept }), ...op.policy } as unknown as P);
    }
  }
  return { of, known: [...all].flatMap(([did, p]) => (p ? [[did, p] as [string, P]] : [])), read: !!apps, limits };
}

/** When the notifications' code last didn't load, and how long they then read as "unread" without waiting for its tries (7.5 s). */
let pushMissedAt = -Infinity;
const PUSH_AGAIN_MS = 30_000;

/**
 * The account's grants with its waiting ops on top, each capability's as it reads; undefined when it is nobody's. With
 * the sign-in out of reach, what waits for the account last signed in here is known, and the rest unread.
 */
export async function accountView(force = false): Promise<AccountView | undefined> {
  const account = await whose();
  if (!account) return undefined;
  const load = async () => {
    const [{ loadCloudAi }, { loadCloudConnections }] = await Promise.all([import("../capabilities/ai-account"), import("../../account/connections/connections-account")]);
    const wait = resourceLoaded("push") || Date.now() - pushMissedAt >= PUSH_AGAIN_MS;
    const pushes = wait ? import("../capabilities/push").then((m) => m.loadCloudPush(force), () => void (pushMissedAt = Date.now())) : undefined;
    return Promise.all([loadCloudAi(force), loadCloudConnections(force), pushes]);
  };
  const [ai, conns, push] = account.reached ? await load() : [];
  const ops = (await read()).filter((op) => op.account === account.id);
  const policies = ai && Object.fromEntries(Object.entries(ai.apps).flatMap(([did, a]) => (a.policy ? [[did, a.policy]] : [])));
  const aiAnswers = answers<{ allowed: boolean; limit: SpendLimit | Unread }>("ai", policies, ops);
  return {
    ai: aiAnswers,
    github: answers("github", conns && (conns.providers.github?.apps ?? {}), ops),
    atproto: answers("atproto", conns && (conns.providers.atproto?.apps ?? {}), ops),
    notifications: answers("notifications", push?.apps, ops),
    limitOf: (did) => {
      const p = aiAnswers.of(did);
      return p === "unread" ? (aiAnswers.limits.has(did) ? aiAnswers.limits.get(did) : "unread") : p?.limit;
    },
  };
}

/** Sends one op; resolves, with what the account took, once it has it (or it no longer applies). Throws its refusal. */
async function send(op: Op): Promise<Taken> {
  const part = await accountPart(op.cap);
  // The account answers the decision that stands: this one, or a later one made elsewhere, which this tab and the
  // others take in its place.
  // Its time is the click's for good, whatever happened since: a failure or a retry never makes it newer than another
  // device's answer. One device's clicks are told apart by their order (workers/cloud/decided.ts).
  const put = async (policy: Policy | { limit: SpendLimit } | null): Promise<Taken> => ({ policy: await part.put(op.did, policy, op.account, { at: op.at ?? 1, seq: op.seq ?? op.at ?? 1 }), as: op.account });
  const held = () => part.held(op.did);
  if (op.kind === "set") return put(op.policy);
  if (op.kind === "reset") return put(null);
  if (op.kind === "upload") return (await held()) ? undefined : put(op.policy);
  // Alone, never with a yes or a no it would repeat: one made elsewhere meanwhile stands. An app without a grant in the
  // account has nothing to limit.
  return put({ limit: op.limit });
}

/** The longest settled() waits: past it the call goes out, and the account's answer says why it can't. */
const SETTLE_MS = 60_000;

/**
 * Resolves once the signed-in account has taken this device's waiting changes to the app's `cap`: a call the account
 * checks goes out after the yes it needs (requestPermission), however slow the connection, or once it is back. Also
 * resolves when the account refused the change, or after SETTLE_MS. The account decides on the call either way.
 */
export async function settled(did: string, cap: AccountCap): Promise<void> {
  const account = await loadAccount();
  if (account.status !== "signed-in") return;
  const waits = async () => (await read()).some((o) => o.account === account.user.id && o.did === did && o.cap === cap && !o.refused);
  if (!(await waits())) return;
  await new Promise<void>((resolve) => {
    const end = () => {
      off();
      clearTimeout(timeout);
      resolve();
    };
    const check = () => void waits().then((w) => w || end(), end);
    const off = onOutboxChanged((d, c) => d === did && c === cap && check());
    const timeout = setTimeout(end, SETTLE_MS);
    // It may have been taken since the first look; and one waiting for its next try is tried now.
    check();
    if (!running) void flush();
  });
}

const RETRY_MS = [2_000, 10_000, 30_000, 120_000];
let tries = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let running: Promise<void> | undefined;

/** Sends again after a while, longer each time it fails: one timer, whoever asks. */
function retryLater() {
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
}

/** Runs fn as the one tab sending (navigator.locks); where there are no locks, as this tab alone. */
const alone = (fn: () => Promise<void>): Promise<void> => (navigator.locks ? navigator.locks.request("alto-grant-outbox", fn) : fn());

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
    if (account.status !== "signed-in") {
      // Nobody's to send now; with the sign-in out of reach, tried again soon.
      if (account.status === "unavailable" && account.unreachable && (await read()).length) retryLater();
      return;
    }
    let failed = false;
    const held = new Set<string>();
    for (;;) {
      // Read again each time: another tab may have added, replaced or sent ops meanwhile.
      const op = (await read()).find((o) => o.account === account.user.id && !held.has(`${o.did} ${o.cap}`));
      if (!op) break;
      let taken: Taken;
      try {
        taken = await send(op);
      } catch (e) {
        const error = e instanceof Error ? e.message : typeof (e as { message?: unknown })?.message === "string" ? (e as { message: string }).message : String(e);
        // Only a no the account said is one: a failed fetch, a deploy or an outage isn't (cloud/refusal.ts). Such a change
        // may have been taken all the same, and sent again it is the same click, which changes nothing (decided.ts).
        const { code, answered: refused = false } = e as { code?: unknown; answered?: boolean };
        await update((ops) => ops.map((o) => (o.id === op.id ? { ...o, error, refused } : o)));
        changed(op.did, op.cap);
        held.add(`${op.did} ${op.cap}`);
        failed = true;
        if (code === "other-user") {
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
    if (failed) retryLater();
    else {
      clearTimeout(timer);
      tries = 0;
    }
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
