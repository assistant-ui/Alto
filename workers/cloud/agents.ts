// The agents a file let in: one grant per consent, kept with the file itself (AppRunner), next to
// who holds a role there, one key per grant. A grant holds its authorization code until it is redeemed, then its
// refresh token, as hashes. Revoking it is deleting it: the next request with any token it gave is refused, because
// AppEntry asks the file's runner on every one. Pure over the runner's KV.
//
// Every change hashes what it needs first and then reads and writes the grant with no await in between, so two
// requests on the same Durable Object never interleave inside one (the runtime runs synchronous code to completion).
//
// A grant can also come from the person's workspace: attaching a file to an agent
// connected to their workspace links a grant here (`workspace`, that workspace grant's id) with no code and no refresh
// token. No token is ever issued for it; only the workspace's own forward, which names the workspace grant, may use it
// (check), and it lives until the workspace, the Share sheet or the person losing their role ends it. The same class
// keeps the workspace's own grants, in the person's Workspace.
import type { Role } from "../dashboard/src/lib/live-workers/model";
import { OAUTH, grantVia, capRole, newGrantId, newSecret, sha256B64, timingSafeEqual, type ClientKind, type Via } from "./oauth";

export interface AgentGrant {
  id: string;
  /** The person who consented; the agent acts as them. */
  user: string;
  /** The client: its client_id, and the name the consent page showed. */
  client: string;
  name: string;
  kind: ClientKind;
  via: Via;
  /** Their role when they consented: the most the agent may ever do here. */
  role: Role;
  /** The resource consented to: the file's address or a URL under it. Every token of the grant names it as aud. */
  resource: string;
  /** What a CLI said it is and where it runs, when it asked with the device grant (`device_name`): shown, never trusted. */
  device?: string;
  /** When they consented, and when a token of it was last issued or used. */
  at: number;
  used?: number;
  /**
   * The authorization code, until redeemed. A device grant's (RFC 8628) is the device code itself: `hash` is its hash,
   * `device` is set, and it has no PKCE challenge or redirect URI; only the token endpoint's device grant redeems it.
   */
  code?: { hash: string; challenge: string; redirect: string; expiresAt: number; device?: true };
  /** The redeemed code's hash: presented again, it revokes the grant (RFC 6749 §4.1.2). */
  codeUsed?: string;
  refresh?: { hash: string; expiresAt: number };
  /**
   * Every refresh token rotated out, until it would have expired anyway: one presented again revokes the grant
   * (OAuth 2.1 §4.3.1). At most OAUTH.spentRefresh (the oldest go; a client refreshing hourly keeps 30 days).
   */
  spent?: { hash: string; until: number }[];
  /**
   * Linked from the person's workspace: the id of the workspace grant whose agent reaches this file through
   * <handle>/mcp. Such a grant has no code and no refresh token, and is usable only through that workspace grant.
   */
  workspace?: string;
}

/** What a client may see of a grant, and the Share sheet shows: no secrets. */
export type AgentView = Pick<AgentGrant, "id" | "user" | "client" | "name" | "kind" | "via" | "role" | "resource" | "device" | "at" | "used"> & {
  /** It reaches the file through its person's workspace. */
  workspace?: true;
};

export interface Kv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
  list<T>(options: { prefix: string }): Iterable<[string, T]>;
}

/**
 * A stored grant as it is read, with the via its client and resource give (oauth.ts grantVia), whatever via it was
 * stored with: a grant made before 8e99f945 kept a via its client declared, and loses it here. Reading never writes
 * it back: #put keeps the via a row was stored with (a grant's own writes, its last use or a refresh, change nothing
 * else of it), so no stored row is corrected.
 */
function asRead(g: AgentGrant): AgentGrant {
  let segments: string[] = [];
  try {
    segments = new URL(g.resource).pathname.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  } catch {
    // Not a URL: no segments, so not a git resource.
  }
  const via = grantVia(g.client, segments);
  return g.via === via ? g : { ...g, via };
}

export type Refusal = { error: string; description: string; revoked?: AgentGrant };
export const isRefusal = (r: unknown): r is Refusal => typeof (r as Refusal | null)?.error === "string";

const PREFIX = "agent:";
const BAD_CODE = { error: "invalid_grant", description: "This authorization code is not valid." } as const;
const BAD_REFRESH = { error: "invalid_grant", description: "This refresh token is not valid." } as const;

export class AgentGrants {
  constructor(
    private readonly kv: Kv,
    private readonly now: () => number = Date.now,
  ) {}

  #all(): AgentGrant[] {
    return [...this.kv.list<AgentGrant>({ prefix: PREFIX })].map(([, g]) => asRead(g));
  }
  /** Stores a grant, with the via its row already has, if any (asRead's correction is never written). */
  #put(g: AgentGrant) {
    const stored = this.kv.get<AgentGrant>(PREFIX + g.id);
    this.kv.put(PREFIX + g.id, stored ? { ...g, via: stored.via } : g);
  }

  /**
   * A grant whose code was redeemed and whose refresh token (or, without one, last access token) can still live. A
   * workspace's linked grant lives until it is revoked.
   */
  #live(g: AgentGrant): boolean {
    if (g.workspace !== undefined) return true;
    const t = this.now();
    if (g.codeUsed === undefined) return g.code !== undefined && g.code.expiresAt > t;
    if (g.refresh) return g.refresh.expiresAt > t;
    return (g.used ?? g.at) + OAUTH.accessS * 1000 > t;
  }

  /** Every live grant, as the Share sheet shows them. */
  list(): AgentView[] {
    return this.#all()
      .filter((g) => (g.codeUsed !== undefined || g.workspace !== undefined) && this.#live(g))
      .sort((a, b) => a.at - b.at)
      .map(view);
  }

  get(id: string): AgentGrant | undefined {
    const g = typeof id === "string" && /^[A-Za-z0-9_-]{16}$/.test(id) ? this.kv.get<AgentGrant>(PREFIX + id) : undefined;
    return g && asRead(g);
  }

  /**
   * A person consented: a new grant with a code for the client to redeem. Grants that can no longer live go, and a
   * person keeps at most OAUTH.grantsPerUser here (their least recently used goes first). Answers the grants that
   * went (`evicted`), for the caller to end what they have open, as for a revoke.
   */
  async consent(
    input: Omit<AgentGrant, "id" | "at" | "used" | "code" | "codeUsed" | "refresh" | "spent"> & ({ challenge: string; redirect: string } | { deviceCode: { hash: string; expiresAt: number } }),
  ): Promise<{ grant: string; secret: string; evicted: AgentGrant[] }> {
    const id = newGrantId();
    // A device grant's code is the device code the client already holds; any other gets a new secret.
    const secret = "deviceCode" in input ? "" : newSecret();
    const hash = "deviceCode" in input ? input.deviceCode.hash : await sha256B64(secret);
    // From here on, no await: read, decide, write.
    const all = this.#all();
    const evicted = all.filter((g) => !this.#live(g));
    const mine = all.filter((g) => g.user === input.user && this.#live(g)).sort((a, b) => (a.used ?? a.at) - (b.used ?? b.at));
    evicted.push(...mine.slice(0, Math.max(0, mine.length - OAUTH.grantsPerUser + 1)));
    for (const g of evicted) this.kv.delete(PREFIX + g.id);
    if ("deviceCode" in input) {
      const { deviceCode, ...rest } = input;
      this.#put({ ...rest, id, at: this.now(), code: { hash, challenge: "", redirect: "", expiresAt: deviceCode.expiresAt, device: true } });
    } else {
      const { challenge, redirect, ...rest } = input;
      this.#put({ ...rest, id, at: this.now(), code: { hash, challenge, redirect, expiresAt: this.now() + OAUTH.codeS * 1000 } });
    }
    return { grant: id, secret, evicted };
  }

  /**
   * The person attached this file to an agent connected to their workspace (workspace grant `workspace`): a linked
   * grant for that agent, with their role here now. The same workspace grant again gets the one it has, with the role
   * brought up to date. As consent, it makes room (`evicted`).
   */
  link(input: Pick<AgentGrant, "user" | "client" | "name" | "kind" | "role" | "resource"> & { workspace: string }): { grant: AgentGrant; evicted: AgentGrant[] } {
    const all = this.#all();
    const had = all.find((g) => g.workspace === input.workspace && g.user === input.user && g.client === input.client);
    if (had) {
      const next: AgentGrant = { ...had, role: input.role, resource: input.resource, name: input.name };
      this.#put(next);
      return { grant: next, evicted: [] };
    }
    const evicted = all.filter((g) => !this.#live(g));
    const mine = all.filter((g) => g.user === input.user && this.#live(g)).sort((a, b) => (a.used ?? a.at) - (b.used ?? b.at));
    evicted.push(...mine.slice(0, Math.max(0, mine.length - OAUTH.grantsPerUser + 1)));
    for (const g of evicted) this.kv.delete(PREFIX + g.id);
    const grant: AgentGrant = { ...input, id: newGrantId(), via: "mcp", at: this.now() };
    this.#put(grant);
    return { grant, evicted };
  }

  /**
   * The token endpoint's authorization_code grant. `roleOf` answers a person's role here now (null: none), read with
   * the grant. Answers the
   * grant, the role its token carries, and a new refresh token; or a refusal, which for a code presented twice, or a
   * person with no role left, also revokes the grant.
   */
  async redeem(input: { grant: string; secret: string; client: string; redirect?: unknown; verifier?: unknown; device?: true; resource?: string; roleOf: (user: string) => Role | null }): Promise<{ grant: AgentGrant; role: Role; refresh: string } | Refusal> {
    const hash = await sha256B64(input.secret);
    const verifierHash = typeof input.verifier === "string" && /^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier) ? await sha256B64(input.verifier) : undefined;
    const refresh = newSecret();
    const refreshHash = await sha256B64(refresh);
    // From here on, no await: read, decide, write.
    const g = this.get(input.grant);
    if (!g) return BAD_CODE;
    if (!g.code) {
      // Redeemed already: whoever presents it again may have stolen it, so its tokens end.
      if (g.codeUsed !== undefined && timingSafeEqual(g.codeUsed, hash)) return { ...BAD_CODE, revoked: this.#revoke(g.id) };
      return BAD_CODE;
    }
    if (!timingSafeEqual(g.code.hash, hash) || g.code.expiresAt <= this.now()) return BAD_CODE;
    if (g.client !== input.client) return { error: "invalid_grant", description: "This code was issued to another client." };
    // A device code only through the device grant, and an authorization code never through it.
    if (g.code.device !== input.device) return BAD_CODE;
    if (!g.code.device) {
      if (input.redirect !== g.code.redirect) return { error: "invalid_grant", description: "redirect_uri is not the one this code was sent to." };
      if (!verifierHash || !timingSafeEqual(verifierHash, g.code.challenge)) return { error: "invalid_grant", description: "code_verifier does not match the code_challenge." };
    }
    if (input.resource !== undefined && input.resource !== g.resource) return { error: "invalid_target", description: "resource is not the one consented to." };
    const role = input.roleOf(g.user);
    if (role === null) return { error: "invalid_grant", description: "You no longer have access to this file.", revoked: this.#revoke(g.id) };
    const next: AgentGrant = { ...g, codeUsed: g.code.hash, used: this.now(), refresh: { hash: refreshHash, expiresAt: this.now() + OAUTH.refreshS * 1000 } };
    delete next.code;
    this.#put(next);
    return { grant: next, role: capRole(g.role, role), refresh };
  }

  /** The refresh_token grant: rotates the refresh token. Any one rotated out, presented again, revokes the grant. */
  async refresh(input: { grant: string; secret: string; client: string; resource?: string; roleOf: (user: string) => Role | null }): Promise<{ grant: AgentGrant; role: Role; refresh: string } | Refusal> {
    const hash = await sha256B64(input.secret);
    const refresh = newSecret();
    const refreshHash = await sha256B64(refresh);
    // From here on, no await: read, decide, write.
    const g = this.get(input.grant);
    if (!g?.refresh) return BAD_REFRESH;
    if (!timingSafeEqual(g.refresh.hash, hash)) {
      if (this.#spent(g, hash)) return { ...BAD_REFRESH, revoked: this.#revoke(g.id) };
      return BAD_REFRESH;
    }
    if (g.refresh.expiresAt <= this.now()) return BAD_REFRESH;
    if (g.client !== input.client) return { error: "invalid_grant", description: "This refresh token was issued to another client." };
    if (input.resource !== undefined && input.resource !== g.resource) return { error: "invalid_target", description: "resource is not the one consented to." };
    const role = input.roleOf(g.user);
    if (role === null) return { error: "invalid_grant", description: "You no longer have access to this file.", revoked: this.#revoke(g.id) };
    const t = this.now();
    const spent = [...(g.spent ?? []).filter((s) => s.until > t), { hash: g.refresh.hash, until: g.refresh.expiresAt }].slice(-OAUTH.spentRefresh);
    const next: AgentGrant = { ...g, used: t, refresh: { hash: refreshHash, expiresAt: t + OAUTH.refreshS * 1000 }, spent };
    this.#put(next);
    return { grant: next, role: capRole(g.role, role), refresh };
  }

  /** Whether `hash` is one of the grant's refresh tokens rotated out (and not yet past when it would have expired). */
  #spent(g: AgentGrant, hash: string): boolean {
    const t = this.now();
    return (g.spent ?? []).some((s) => s.until > t && timingSafeEqual(s.hash, hash));
  }

  /**
   * Whether a token of grant `id` may be used now by `user` through `client` for `resource` (its aud): the grant is
   * redeemed, still lives, and is that person's, that client's, for that resource. `workspace`: the request is the
   * workspace's forward for that workspace grant, and only a grant linked from it passes; without it, a linked grant
   * never does. Notes the use (at most once a minute).
   */
  check(id: string, user: string, client: string, resource: string, workspace?: string): AgentGrant | undefined {
    const g = this.get(id);
    if (!g || g.user !== user || g.client !== client || g.resource !== resource || !this.#live(g)) return undefined;
    if (g.workspace !== workspace || (workspace === undefined && g.codeUsed === undefined)) return undefined;
    if ((g.used ?? 0) < this.now() - 60_000) this.#put({ ...g, used: this.now() });
    return g;
  }

  /**
   * Revokes a grant for its client with one of its tokens (RFC 7009): the current refresh token or one rotated out
   * (its secret, checked against the hashes), or `verified` for an access token whose signature was checked. Never
   * on a grant id alone.
   */
  async revokeWith(id: string, client: string, proof: { secret: string } | { verified: true }): Promise<AgentGrant | undefined> {
    const hash = "secret" in proof ? await sha256B64(proof.secret) : undefined;
    // From here on, no await.
    const g = this.get(id);
    if (!g || g.client !== client) return undefined;
    if (hash !== undefined && !((g.refresh && timingSafeEqual(g.refresh.hash, hash)) || this.#spent(g, hash))) return undefined;
    return this.#revoke(g.id);
  }

  /** Revokes one grant (the Share sheet's Revoke, by someone allowed); answers it, or undefined when there was none. */
  revoke(id: string): AgentGrant | undefined {
    return this.get(id) ? this.#revoke(id) : undefined;
  }

  /** Revokes every grant of a person (they left, or lost their role). */
  revokeUser(user: string): AgentGrant[] {
    const gone = this.#all().filter((g) => g.user === user);
    for (const g of gone) this.kv.delete(PREFIX + g.id);
    return gone;
  }

  #revoke(id: string): AgentGrant | undefined {
    const g = this.kv.get<AgentGrant>(PREFIX + id);
    if (!g) return undefined;
    this.kv.delete(PREFIX + id);
    return g;
  }
}

export function view(g: AgentGrant): AgentView {
  return {
    id: g.id,
    user: g.user,
    client: g.client,
    name: g.name,
    kind: g.kind,
    via: g.via,
    role: g.role,
    resource: g.resource,
    ...(g.device !== undefined ? { device: g.device } : {}),
    at: g.at,
    ...(g.used !== undefined ? { used: g.used } : {}),
    ...(g.workspace !== undefined ? { workspace: true as const } : {}),
  };
}
