// Asks accounts again about someone the cloud admitted (assistant-internal: people.membership and people.sessionLive,
// service-only admin RPC operations behind people:membership.read): an agent's refresh, which has no sign-in, sees a
// person who left, and a token in another site's shell, whose request carries no sign-in, sees one that ended.
// The cloud authenticates as its own client (ACCOUNTS_CLIENT_ID) with a fresh Cloudflare OIDC token from its
// ACCOUNTS_OIDC binding (wrangler.jsonc's oidc_tokens), which names this Worker; accounts trusts that Worker for this
// client (assistant-internal apps/accounts/core/admin/seed.ts). Without the binding (wrangler dev) there is nothing to
// ask, and refreshes read the kept sign-in.
import { getServiceToken } from "aui-auth/service";
import type { Membership } from "./auth";

/** What accounts says of one person: gone, or the parts of their account isMember reads. */
export type AccountsAnswer = { status: "active"; staff: boolean; email: string; emailVerified: boolean } | { status: "disabled" | "deleted" };

/** A disabled or deleted account, as a kept membership: no member, whatever the list. */
const GONE: Membership = { staff: false, email: null, emailVerified: false, closed: true };

/** The membership to keep for an answer. */
export const membershipFrom = (a: AccountsAnswer): Membership =>
  a.status === "active" ? { staff: a.staff, email: a.email, emailVerified: a.emailVerified } : GONE;

const ADMIN_API_RESOURCE = "urn:aui:accounts-admin";
const MEMBERSHIP_READ = "people:membership.read";
const TIMEOUT_MS = 5000;

interface AccountsEnv {
  AUI_ISSUER?: string;
  ACCOUNTS_CLIENT_ID?: string;
  ACCOUNTS_OIDC?: { getToken(): Promise<string> };
}
type Log = (event: string, fields: Record<string, unknown>) => void;

/**
 * One operation of accounts' admin API as this cloud: its result, or undefined when accounts can't be asked or reached
 * (a refused or failed token, a failed call, an operation it doesn't have), logged. `ms`: the limit of each of the two steps.
 */
async function ask(env: AccountsEnv, op: string, input: object, ms: number, log: Log, fetchImpl: typeof fetch): Promise<unknown> {
  const failed = `accounts-${op.replace(/^people\./, "")}-failed`;
  try {
    const token = await getServiceToken({
      issuer: env.AUI_ISSUER!,
      clientId: env.ACCOUNTS_CLIENT_ID!,
      resource: ADMIN_API_RESOURCE,
      scopes: [MEMBERSHIP_READ],
      // A fresh token for every request, retries included: accounts spends each once.
      credential: { kind: "workload", token: () => env.ACCOUNTS_OIDC!.getToken() },
      fetch: fetchImpl,
      timeoutMs: ms,
    });
    const res = await fetchImpl(new URL(`/api/admin/v1/rpc/${op}`, env.AUI_ISSUER), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
      // Accounts answers this itself: an answer in the 300s is a failed call, never followed.
      redirect: "manual",
      signal: AbortSignal.timeout(ms),
    });
    if (!res.ok) {
      log(failed, { status: res.status });
      return undefined;
    }
    return ((await res.json()) as { result?: unknown }).result;
  } catch (error) {
    log(failed, { error: error instanceof Error ? error.name : "unknown" });
    return undefined;
  }
}

const canAsk = (env: AccountsEnv) => !!(env.AUI_ISSUER && env.ACCOUNTS_CLIENT_ID && env.ACCOUNTS_OIDC);

/**
 * Asks accounts about one person: their answer, or undefined when accounts can't be asked or reached (no binding,
 * a refused or failed token, a failed call, an answer of the wrong shape), when the caller keeps what it has.
 */
export function accountsMembership(env: AccountsEnv, log: Log, fetchImpl: typeof fetch = fetch): ((user: string) => Promise<AccountsAnswer | undefined>) | undefined {
  if (!canAsk(env)) return undefined;
  return async (user) => {
    const result = await ask(env, "people.membership", { ids: [user] }, TIMEOUT_MS, log, fetchImpl);
    if (result === undefined) return undefined;
    const people = (result as { people?: unknown[] } | null)?.people;
    const answer = people?.find((p) => (p as { id?: unknown } | null)?.id === user);
    return parseAnswer(answer) ?? (log("accounts-membership-failed", { shape: true }), undefined);
  };
}

/** How long a token in another site's shell waits for accounts' word on its sign-in, before it goes by what is known here. */
const SIGN_IN_WAIT_MS = 2_000;
/** After no answer in that time, how long nobody asks again (in this isolate): each token would wait for nothing. */
const SIGN_IN_QUIET_MS = 60_000;
let quietUntil = 0;

/**
 * Asks accounts whether a person's sign-in (its `sid`) is still good (people.sessionLive): false is definite, true is
 * only accounts' own session's, undefined is no answer in time, also while accounts doesn't have the operation. A no that
 * comes later still counts: `late` runs then, kept alive by `keep` (waitUntil). It doesn't count as using the sign-in.
 */
export function accountsSignInLive(env: AccountsEnv, log: Log, keep: (work: Promise<unknown>) => void, fetchImpl: typeof fetch = fetch) {
  return async (userId: string, sessionId: string, late: () => void | Promise<void>): Promise<boolean | undefined> => {
    if (!canAsk(env) || Date.now() < quietUntil) return undefined;
    const startedAt = Date.now();
    const asked = ask(env, "people.sessionLive", { userId, sessionId }, TIMEOUT_MS, log, fetchImpl).then((r) => {
      const live = (r as { live?: unknown } | undefined)?.live;
      if (typeof live !== "boolean") return undefined;
      log("accounts-sessionLive", { live, ms: Date.now() - startedAt });
      return live;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waited = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), SIGN_IN_WAIT_MS)));
    const said = await Promise.race([asked, waited]);
    clearTimeout(timer);
    if (typeof said === "boolean") return said;
    quietUntil = Date.now() + SIGN_IN_QUIET_MS;
    if (said === "late") {
      log("accounts-sessionLive-failed", { late: true });
      keep(asked.then((live) => (live === false ? late() : undefined)));
    }
    return undefined;
  };
}

function parseAnswer(v: unknown): AccountsAnswer | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const a = v as Record<string, unknown>;
  if (a.status === "disabled" || a.status === "deleted") return { status: a.status };
  if (a.status === "active" && typeof a.staff === "boolean" && typeof a.email === "string" && typeof a.emailVerified === "boolean") {
    return { status: "active", staff: a.staff, email: a.email, emailVerified: a.emailVerified };
  }
  return undefined;
}
