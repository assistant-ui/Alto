// Asks accounts again about someone the cloud admitted (assistant-internal: people.membership, a service-only admin
// RPC operation behind people:membership.read), so an agent's refresh, which has no sign-in, sees a person who left.
// The cloud authenticates as its own client (ACCOUNTS_CLIENT_ID) with a fresh Cloudflare OIDC token from its
// ACCOUNTS_OIDC binding (wrangler.jsonc's oidc_tokens), which names this Worker; accounts trusts that Worker for this
// client (assistant-internal apps/accounts/lib/admin/seed.ts). Without the binding (wrangler dev) there is nothing to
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

/**
 * Asks accounts about one person: their answer, or undefined when accounts can't be asked or reached (no binding,
 * a refused or failed token, a failed call, an answer of the wrong shape), when the caller keeps what it has.
 */
export function accountsMembership(
  env: { AUI_ISSUER?: string; ACCOUNTS_CLIENT_ID?: string; ACCOUNTS_OIDC?: { getToken(): Promise<string> } },
  log: (event: string, fields: Record<string, unknown>) => void,
  fetchImpl: typeof fetch = fetch,
): ((user: string) => Promise<AccountsAnswer | undefined>) | undefined {
  const { AUI_ISSUER: issuer, ACCOUNTS_CLIENT_ID: clientId, ACCOUNTS_OIDC: oidc } = env;
  if (!issuer || !clientId || !oidc) return undefined;
  return async (user) => {
    try {
      const token = await getServiceToken({
        issuer,
        clientId,
        resource: ADMIN_API_RESOURCE,
        scopes: [MEMBERSHIP_READ],
        // A fresh token for every request, retries included: accounts spends each once.
        credential: { kind: "workload", token: () => oidc.getToken() },
        // The token never follows a redirect to another host.
        fetch: (url, init) => fetchImpl(url, { ...init, redirect: "manual" }),
        timeoutMs: TIMEOUT_MS,
      });
      const res = await fetchImpl(new URL("/api/admin/v1/rpc/people.membership", issuer), {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ ids: [user] }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) {
        log("accounts-membership-failed", { status: res.status });
        return undefined;
      }
      const body = (await res.json()) as { result?: { people?: unknown[] } };
      const answer = body.result?.people?.find((p) => (p as { id?: unknown } | null)?.id === user);
      return parseAnswer(answer) ?? (log("accounts-membership-failed", { shape: true }), undefined);
    } catch (error) {
      log("accounts-membership-failed", { error: error instanceof Error ? error.name : "unknown" });
      return undefined;
    }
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
