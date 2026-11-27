// The agents a file let in (docs/oauth.md): one grant per consent, kept with the file itself (AppRunner), next to
// who holds a role there. A grant holds its authorization code until it is redeemed, then its refresh token, as
// hashes. Revoking it is deleting it: the next request with any token it gave is refused, because AppEntry asks the
// file's runner on every one. Pure over the runner's KV, so the unit tests run it on a Map.
import type { Role } from "../src/lib/live-workers/model";
import { OAUTH, capRole, newGrantId, newSecret, pkceOk, sha256B64, timingSafeEqual, type Via } from "./oauth";

export interface AgentGrant {
  id: string;
  /** The person who consented; the agent acts as them. */
  user: string;
  /** The client: its client_id, and the name the consent page showed. */
  client: string;
  name: string;
  kind: "cimd" | "dcr";
  via: Via;
  /** Their role when they consented: the most the agent may ever do here. */
  role: Role;
  /** The resource consented to: the file's address or a URL under it. */
  resource: string;
  /** When they consented, and when a token of it was last issued or used. */
  at: number;
  used?: number;
  /** The authorization code, until redeemed. */
  code?: { hash: string; challenge: string; redirect: string; expiresAt: number };
  /** The redeemed code's hash: presented again, it revokes the grant (RFC 6749 §4.1.2). */
  codeUsed?: string;
  refresh?: { hash: string; expiresAt: number };
  /** Refresh tokens rotated out: one presented again revokes the grant (OAuth 2.1 §4.3.1). */
  spent?: string[];
}

/** What a client may see of a grant, and the Share sheet shows: no secrets. */
export type AgentView = Pick<AgentGrant, "id" | "user" | "client" | "name" | "kind" | "via" | "role" | "resource" | "at" | "used">;

export interface Kv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
}

export type Refusal = { error: string; description: string; revoked?: AgentGrant };
export const isRefusal = (r: unknown): r is Refusal => typeof (r as Refusal | null)?.error === "string";

const KEY = "agents";

export class AgentGrants {
  constructor(
    private readonly kv: Kv,
    private readonly now: () => number = Date.now,
  ) {}

  #all(): Record<string, AgentGrant> {
    return { ...(this.kv.get<Record<string, AgentGrant>>(KEY) ?? {}) };
  }
  #save(all: Record<string, AgentGrant>) {
    this.kv.put(KEY, all);
  }

  /** A grant whose code was redeemed and whose refresh token (or, without one, last access token) can still live. */
  #live(g: AgentGrant): boolean {
    const t = this.now();
    if (g.codeUsed === undefined) return g.code !== undefined && g.code.expiresAt > t;
    if (g.refresh) return g.refresh.expiresAt > t;
    return (g.used ?? g.at) + OAUTH.accessS * 1000 > t;
  }

  /** Every live grant, as the Share sheet shows them. */
  list(): AgentView[] {
    return Object.values(this.#all())
      .filter((g) => g.codeUsed !== undefined && this.#live(g))
      .sort((a, b) => a.at - b.at)
      .map(view);
  }

  get(id: string): AgentGrant | undefined {
    return this.#all()[id];
  }

  /**
   * A person consented: a new grant with a code for the client to redeem. Grants that can no longer live go, and a
   * person keeps at most OAUTH.grantsPerUser here (their least recently used goes first).
   */
  async consent(input: Omit<AgentGrant, "id" | "at" | "used" | "code" | "codeUsed" | "refresh" | "spent"> & { challenge: string; redirect: string }): Promise<{ grant: string; secret: string }> {
    const all = this.#all();
    for (const [id, g] of Object.entries(all)) if (!this.#live(g)) delete all[id];
    const mine = Object.values(all)
      .filter((g) => g.user === input.user)
      .sort((a, b) => (a.used ?? a.at) - (b.used ?? b.at));
    for (const g of mine.slice(0, Math.max(0, mine.length - OAUTH.grantsPerUser + 1))) delete all[g.id];
    const id = newGrantId();
    const secret = newSecret();
    const { challenge, redirect, ...rest } = input;
    all[id] = { ...rest, id, at: this.now(), code: { hash: await sha256B64(secret), challenge, redirect, expiresAt: this.now() + OAUTH.codeS * 1000 } };
    this.#save(all);
    return { grant: id, secret };
  }

  /**
   * The token endpoint's authorization_code grant. `role` is the person's role here now (null: none). Answers the
   * grant, the role its token carries, and a new refresh token when the client takes them; or a refusal, which for a
   * code presented twice, or a person with no role left, also revokes the grant.
   */
  async redeem(input: { grant: string; secret: string; client: string; redirect: unknown; verifier: unknown; resource?: string; refresh: boolean; role: Role | null }): Promise<{ grant: AgentGrant; role: Role; refresh?: string } | Refusal> {
    const all = this.#all();
    const g = all[input.grant];
    const bad = { error: "invalid_grant", description: "This authorization code is not valid." };
    if (!g) return bad;
    const hash = await sha256B64(input.secret);
    if (!g.code) {
      // Redeemed already: whoever presents it again may have stolen it, so its tokens end.
      if (g.codeUsed !== undefined && timingSafeEqual(g.codeUsed, hash)) return { ...bad, revoked: this.#revoke(all, g.id) };
      return bad;
    }
    if (!timingSafeEqual(g.code.hash, hash) || g.code.expiresAt <= this.now()) return bad;
    if (g.client !== input.client) return { error: "invalid_grant", description: "This code was issued to another client." };
    if (input.redirect !== g.code.redirect) return { error: "invalid_grant", description: "redirect_uri is not the one this code was sent to." };
    if (!(await pkceOk(input.verifier, g.code.challenge))) return { error: "invalid_grant", description: "code_verifier does not match the code_challenge." };
    if (input.resource !== undefined && input.resource !== g.resource) return { error: "invalid_target", description: "resource is not the one consented to." };
    if (input.role === null) return { error: "invalid_grant", description: "You no longer have access to this file.", revoked: this.#revoke(all, g.id) };
    const next: AgentGrant = { ...g, codeUsed: g.code.hash, used: this.now() };
    delete next.code;
    let refresh: string | undefined;
    if (input.refresh) {
      refresh = newSecret();
      next.refresh = { hash: await sha256B64(refresh), expiresAt: this.now() + OAUTH.refreshS * 1000 };
    }
    all[g.id] = next;
    this.#save(all);
    return { grant: next, role: capRole(g.role, input.role), ...(refresh ? { refresh } : {}) };
  }

  /** The refresh_token grant: rotates the refresh token. One rotated out already, presented again, revokes the grant. */
  async refresh(input: { grant: string; secret: string; client: string; resource?: string; role: Role | null }): Promise<{ grant: AgentGrant; role: Role; refresh: string } | Refusal> {
    const all = this.#all();
    const g = all[input.grant];
    const bad = { error: "invalid_grant", description: "This refresh token is not valid." };
    if (!g?.refresh) return bad;
    const hash = await sha256B64(input.secret);
    if (!timingSafeEqual(g.refresh.hash, hash)) {
      if ((g.spent ?? []).some((s) => timingSafeEqual(s, hash))) return { ...bad, revoked: this.#revoke(all, g.id) };
      return bad;
    }
    if (g.refresh.expiresAt <= this.now()) return bad;
    if (g.client !== input.client) return { error: "invalid_grant", description: "This refresh token was issued to another client." };
    if (input.resource !== undefined && input.resource !== g.resource) return { error: "invalid_target", description: "resource is not the one consented to." };
    if (input.role === null) return { error: "invalid_grant", description: "You no longer have access to this file.", revoked: this.#revoke(all, g.id) };
    const refresh = newSecret();
    all[g.id] = {
      ...g,
      used: this.now(),
      refresh: { hash: await sha256B64(refresh), expiresAt: this.now() + OAUTH.refreshS * 1000 },
      spent: [...(g.spent ?? []), g.refresh.hash].slice(-8),
    };
    this.#save(all);
    return { grant: all[g.id]!, role: capRole(g.role, input.role), refresh };
  }

  /**
   * Whether a token of grant `id` may be used now by `user` through `client`: the grant is redeemed and still lives.
   * Notes the use (at most once a minute).
   */
  check(id: string, user: string, client: string): AgentGrant | undefined {
    const all = this.#all();
    const g = all[id];
    if (!g || g.codeUsed === undefined || g.user !== user || g.client !== client) return undefined;
    if (g.refresh && g.refresh.expiresAt <= this.now()) return undefined;
    if ((g.used ?? 0) < this.now() - 60_000) {
      all[id] = { ...g, used: this.now() };
      this.#save(all);
    }
    return g;
  }

  /** Revokes one grant; answers it, or undefined when there was none. */
  revoke(id: string): AgentGrant | undefined {
    return this.#revoke(this.#all(), id);
  }

  /** Revokes every grant of a person (they left, or lost their role). */
  revokeUser(user: string): AgentGrant[] {
    const all = this.#all();
    const gone = Object.values(all).filter((g) => g.user === user);
    for (const g of gone) delete all[g.id];
    if (gone.length) this.#save(all);
    return gone;
  }

  #revoke(all: Record<string, AgentGrant>, id: string): AgentGrant | undefined {
    const g = all[id];
    if (!g) return undefined;
    delete all[id];
    this.#save(all);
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
    at: g.at,
    ...(g.used !== undefined ? { used: g.used } : {}),
  };
}
