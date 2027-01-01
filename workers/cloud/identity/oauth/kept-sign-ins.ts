// Host-owned sign-in (sign-in.ts), the part that holds what is secret: the PKCE verifier, the code's exchange, the tokens
// and their refresh, the last outcome. It runs in the host, never in the app's backend: the app's code gets an access
// token (env.alto.oauth(def).token()) and nothing else. Its rows are kept where the host says (SignInHost.rows), sealed
// with a key the host gives to nobody; the provider is reached with the host's fetch, by the app's own network rules.
// The client is the publisher's (the app's configuration, under the names the definition gives), else the one the
// file's owner gave the host. A flow waits OAUTH_FLOW_MS for its code.
import { OAUTH_FLOW_MS, oauthDefinition, revokesFor, type KeptClient, type OAuthDefinition } from "./sign-in.ts";

/** A sealed row and when it was written. */
export interface SignInRow {
  value: string;
  at: number;
}

export interface SignInHost {
  /** The rows, where the app's code can't read or write them. `names`: those that start with `prefix`, in order. */
  rows: { get(name: string): SignInRow | undefined; put(name: string, row: SignInRow): void; delete(name: string): void; names(prefix: string): string[] };
  /** The host's AES-GCM key for these rows alone. */
  key(): Promise<CryptoKey>;
  /** The app's configuration values (its publisher's secrets), by name. */
  config(): Promise<Record<string, string>>;
  /** The client the file's owner gave this host under the config name `name`. */
  ownClient(name: string): Promise<KeptClient | undefined>;
  /**
   * A request to the provider, by the app's network rules. Never on to where a redirect points (`redirect`, which the
   * host passes to its fetch as it is): a 307 or 308 would send the body, the client's secret and the tokens in it, to
   * that host. `signal` ends it when it took too long.
   */
  fetch(url: string, init: { method: "POST"; redirect: "manual"; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<Response>;
}

/** A row as a build before this one kept it in the app's own storage, sealed with the app's sealing key. */
export interface OldSignInRow {
  name: string;
  value: string;
  at: number;
}

interface Tokens {
  access: string;
  refresh?: string;
  expires?: number;
  client: string;
  generation?: string;
  token: string;
  revoke?: string;
  scopes: string[];
  /** Its provider refused to renew it for a reason in REFUSED: signed out for the person, and still tried by token(). */
  refused?: true;
}
interface FlowRow {
  verifier: string;
  client: string;
  generation?: string;
  redirect: string;
  def: OAuthDefinition;
  at: number;
}
type Client = { id: string; secret?: string; own: boolean; generation?: string };

/**
 * What is taken over of old rows, which the app could write: the longest name and value (a sign-in's row is a few
 * hundred bytes, an access token may be a few thousand), and the most rows a file has here in all.
 */
const NAME_CHARS = 512;
const OLD_ROW_CHARS = 16_384;
const MOST_ROWS = 64;
/** The most sign-ins under way at once: the oldest go first. */
const MOST_FLOWS = 16;
/** How long the provider has to answer, and the most that is read of its answer. */
const PROVIDER_MS = 15_000;
const PROVIDER_BYTES = 65_536;

/**
 * Refusals of the app's client that waiting doesn't end (RFC 6749, 5.2; the last is GitHub's). Its publisher may repair
 * it, so a sign-in whose renewal is refused for one is kept. A new sign-in may be refused for them too: state()'s error
 * says "refused" of both.
 */
const REFUSED = new Set<unknown>(["invalid_client", "unauthorized_client", "incorrect_client_credentials"]);

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const utf8 = (text: string) => new TextEncoder().encode(text);

// GitHub omits scopes already covered by a wider grant. These relationships hold only for its own answers.
// https://docs.github.com/en/enterprise-cloud@latest/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps#available-scopes
function includeGitHubScopes(got: Set<string>) {
  if (got.has("user")) for (const scope of ["read:user", "user:email", "user:follow"]) got.add(scope);
  if (got.has("repo")) for (const scope of ["public_repo", "repo:status", "repo_deployment", "repo:invite", "security_events", "admin:repo_hook"]) got.add(scope);
  if (got.has("admin:enterprise")) for (const scope of ["manage_runners:enterprise", "manage_billing:enterprise", "read:enterprise"]) got.add(scope);
  if (got.has("project")) got.add("read:project");
  for (const resource of ["repo_hook", "org", "public_key", "gpg_key"]) {
    if (got.has(`admin:${resource}`)) got.add(`write:${resource}`);
    if (got.has(`write:${resource}`)) got.add(`read:${resource}`);
  }
}

class Refused extends Error {}

export type KeptSignIns = ReturnType<typeof keptSignIns>;

export function keptSignIns(host: SignInHost) {
  const refreshing = new Map<string, Promise<string | undefined>>();
  const seal = async (name: string, value: unknown): Promise<string> => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: utf8(`sign-in:${name}`) }, await host.key(), utf8(JSON.stringify(value))));
    return `${b64url(iv)}.${b64url(ct)}`;
  };
  const open = async (key: CryptoKey, bound: string, sealed: string): Promise<unknown> => {
    try {
      const [iv, ct] = sealed.split(".");
      return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64url(iv!), additionalData: utf8(bound) }, key, unb64url(ct!))));
    } catch {
      return undefined;
    }
  };
  const put = async (name: string, value: unknown) => host.rows.put(name, { value: await seal(name, value), at: Date.now() });
  const get = async <T>(name: string): Promise<T | undefined> => {
    const row = host.rows.get(name);
    if (!row) return undefined;
    let key: CryptoKey;
    try {
      key = await host.key();
    } catch {
      return undefined;
    }
    return (await open(key, `sign-in:${name}`, row.value)) as T | undefined;
  };
  const drop = (name: string) => host.rows.delete(name);
  const keyOf = (def: OAuthDefinition) => `${def.token}\n${def.clientId}${def.account ? `\n${def.account}` : ""}`;
  const checked = (raw: unknown): OAuthDefinition => {
    const def = oauthDefinition(raw);
    if (typeof def === "string") throw new Refused(`oauth: ${def}`);
    return def;
  };
  // The publisher's client (its configuration under the names def gives, all of them), else the owner's own on this host.
  const clientOf = async (def: OAuthDefinition): Promise<Client | undefined> => {
    const config = await host.config();
    const id = config[def.clientId];
    const secret = def.clientSecret ? config[def.clientSecret] : undefined;
    if (typeof id === "string" && id && (!def.clientSecret || (typeof secret === "string" && secret))) return { id, ...(def.clientSecret ? { secret } : {}), own: false };
    const mine = await host.ownClient(def.clientId);
    if (!mine || typeof mine.id !== "string" || (def.clientSecret && typeof mine.secret !== "string")) return undefined;
    // Only for the token URL and authorize origin the owner gave it for: its secret goes to no other.
    if (mine.token !== def.token || mine.authorize !== new URL(def.authorize).origin) return undefined;
    return { id: mine.id, generation: mine.generation, ...(def.clientSecret ? { secret: mine.secret } : {}), own: true };
  };
  // Check the owner's client again after waiting for the provider.
  const stillKept = async (def: OAuthDefinition, client: Client) => {
    const mine = await host.ownClient(def.clientId);
    return mine?.id === client.id && mine.generation === client.generation;
  };
  // Over a minute is left of its access token, or the provider named no end.
  const fresh = (t: Tokens) => typeof t.expires !== "number" || t.expires - 60_000 > Date.now();
  // The sign-in, when it is this client's, at this token URL, with every scope def asks for, and still good for a token:
  // one that ran out with nothing to renew it is none, for token() and state() alike. One that can be renewed stays,
  // whatever its provider answers but that it is over (invalid_grant, GitHub's bad_refresh_token). Of one it refused,
  // state() says signed-out (see REFUSED).
  const tokensOf = async (def: OAuthDefinition, client: Client | undefined): Promise<Tokens | undefined> => {
    const t = await get<Tokens>(`tokens:${keyOf(def)}`);
    if (!t || !client || t.client !== client.id || t.generation !== client.generation || t.token !== def.token) return undefined;
    if (!Array.isArray(t.scopes) || !def.scopes.every((s) => t.scopes.includes(s))) return undefined;
    return fresh(t) || t.refresh ? t : undefined;
  };
  /**
   * One request to the provider: whether it said yes, and the start of its answer. In PROVIDER_MS, headers and body, or it
   * throws: the wait is ended here, whatever the host's fetch does with the signal, and what comes later is dropped.
   */
  const ask = async (url: string, headers: Record<string, string>, body: URLSearchParams): Promise<{ ok: boolean; text: string }> => {
    const ending = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, no) => {
      timer = setTimeout(() => {
        no(new Refused("oauth: the provider didn't answer in time."));
        ending.abort();
      }, PROVIDER_MS);
    });
    const answer = (async () => {
      const res = await host.fetch(url, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: body.toString(), signal: ending.signal });
      // A redirect is no answer, and a host that followed one all the same is not believed: nothing of it is read.
      if (res.redirected || res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
        void res.body?.cancel().catch(() => {});
        return { ok: false, text: "" };
      }
      const reader = res.body?.getReader();
      const parts: Uint8Array[] = [];
      let size = 0;
      try {
        while (reader && size < PROVIDER_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          parts.push(value.subarray(0, PROVIDER_BYTES - size));
          size += value.byteLength;
        }
      } finally {
        void reader?.cancel().catch(() => {});
      }
      return { ok: res.ok, text: new TextDecoder().decode(await new Blob(parts as BlobPart[]).arrayBuffer()) };
    })();
    answer.catch(() => {});
    try {
      return await Promise.race([answer, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const exchange = async (def: OAuthDefinition, client: Client, params: Record<string, string>) => {
    const body = new URLSearchParams(params);
    body.set("client_id", client.id);
    if (client.secret) body.set("client_secret", client.secret);
    const { ok, text } = await ask(def.token, { accept: "application/json" }, body);
    let answer: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === "object") answer = parsed as Record<string, unknown>;
    } catch {}
    return { ok, answer };
  };
  // Where a kept sign-in is ended: where its row says, on its token URL's origin alone (a row may be an old one the
  // app wrote). A row from before it said (Dec 22, 2026), and not refreshed since, is Google's: no other app signed in then.
  const revokeOf = (t: Tokens): string | undefined => {
    if (typeof t.revoke === "string") return typeof t.token === "string" && revokesFor(t.revoke, t.token) ? t.revoke : undefined;
    return t.token === "https://oauth2.googleapis.com/token" ? "https://oauth2.googleapis.com/revoke" : undefined;
  };
  const revoke = async (url: string, t: Tokens): Promise<boolean> => {
    try {
      return (await ask(url, {}, new URLSearchParams({ token: t.refresh ?? t.access }))).ok;
    } catch {
      return false;
    }
  };
  /** Flows past their time go, and of the rest all but the newest MOST_FLOWS. */
  const pruneFlows = () => {
    const flows = host.rows.names("flow:").map((name) => ({ name, at: host.rows.get(name)?.at ?? 0 })).sort((a, b) => b.at - a.at);
    for (const [i, f] of flows.entries()) if (i >= MOST_FLOWS - 1 || f.at < Date.now() - OAUTH_FLOW_MS) drop(f.name);
  };
  const state = async (raw: unknown): Promise<{ status: "needs-client"; account?: string } | { status: "signed-in"; account?: string } | { status: "signed-out"; account?: string; own: boolean; error?: string; kept?: true }> => {
    const def = checked(raw);
    const client = await clientOf(def);
    const account = def.account ? { account: def.account } : {};
    if (!client) return { status: "needs-client", ...account };
    const t = await tokensOf(def, client);
    if (t && !t.refused) return { status: "signed-in", ...account };
    const error = await get<string>(`error:${keyOf(def)}`);
    if (error) drop(`error:${keyOf(def)}`);
    return { status: "signed-out", ...account, own: client.own, ...(typeof error === "string" ? { error } : t ? { error: "refused" } : {}), ...(t ? { kept: true } : {}) };
  };
  /** What an answer with an access token gives. */
  const given = (answer: Record<string, unknown>) => ({
    access: answer.access_token as string,
    ...(typeof answer.refresh_token === "string" ? { refresh: answer.refresh_token } : {}),
    ...(typeof answer.expires_in === "number" ? { expires: Date.now() + answer.expires_in * 1000 } : {}),
  });
  const tokenOf = async (def: OAuthDefinition): Promise<string | undefined> => {
    const client = await clientOf(def);
    const t = await tokensOf(def, client);
    if (!t || !client) return undefined;
    if (!t.refresh || fresh(t)) return t.access;
    const k = keyOf(def);
    const refreshKey = JSON.stringify([k, client.id, client.generation]);
    let running = refreshing.get(refreshKey);
    if (!running) {
      running = (async () => {
        // Read again: a call that read the tokens before another refresh ended would refresh once more with the
        // refresh token that one rotated away (invalid_grant, which signs the file out).
        const now = await tokensOf(def, client);
        if (!now) return undefined;
        if (!now.refresh || fresh(now)) return now.access;
        const { ok, answer } = await exchange(def, client, { grant_type: "refresh_token", refresh_token: now.refresh }).catch((e: unknown) => {
          throw e instanceof Refused ? e : new Refused("oauth: the provider's token endpoint couldn't be reached.");
        });
        // A sign-out, or another sign-in, while the provider answered: this refresh is of a sign-in that is no more.
        const name = `tokens:${k}`;
        const row = host.rows.get(name);
        const current = await get<Tokens>(name);
        if (!current || current.refresh !== now.refresh || current.generation !== now.generation) return undefined;
        if (client.own && !(await stillKept(def, client))) {
          if (def.revoke && typeof answer.access_token === "string") await revoke(def.revoke, { ...now, ...given(answer) });
          return undefined;
        }
        // Reading and sealing wait too: only the row just read is written over or dropped.
        const keep = async (t: Tokens) => {
          const value = await seal(name, t);
          if (host.rows.get(name)?.value !== row?.value) return false;
          host.rows.put(name, { value, at: Date.now() });
          return true;
        };
        if (!ok || typeof answer.access_token !== "string") {
          if (answer.error === "invalid_grant" || answer.error === "bad_refresh_token") {
            if (host.rows.get(name)?.value === row?.value) drop(name);
            return undefined;
          }
          if (REFUSED.has(answer.error)) {
            await keep({ ...now, refused: true });
            return undefined;
          }
          if (ok) throw new Refused("oauth: the provider's token endpoint gave no access token.");
          throw new Refused(`oauth: the provider's token endpoint refused a refresh (${typeof answer.error === "string" ? answer.error.slice(0, 64) : "error"}).`);
        }
        const { refused: _, ...rest } = now;
        const renewed = await keep({ ...rest, ...(def.revoke ? { revoke: def.revoke } : {}), ...given(answer) });
        return renewed ? answer.access_token : undefined;
      })();
      refreshing.set(refreshKey, running);
      const done = () => refreshing.delete(refreshKey);
      running.then(done, done);
    }
    return running;
  };

  return {
    state,
    /** The provider's page for a new flow whose state is `input.state`, or that the app has no client here. */
    async start(raw: unknown, input: { state: string; redirectUri: string }): Promise<{ url: string } | { error: "needs-client" }> {
      const def = checked(raw);
      const client = await clientOf(def);
      if (!client) return { error: "needs-client" };
      pruneFlows();
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(verifier))));
      const url = new URL(def.authorize);
      for (const [k, v] of Object.entries(def.params)) url.searchParams.set(k, v);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("client_id", client.id);
      url.searchParams.set("redirect_uri", input.redirectUri);
      if (def.scopes.length) url.searchParams.set("scope", def.scopes.join(" "));
      url.searchParams.set("state", input.state);
      url.searchParams.set("code_challenge", challenge);
      url.searchParams.set("code_challenge_method", "S256");
      await put(`flow:${input.state}`, { verifier, client: client.id, generation: client.generation, redirect: input.redirectUri, def, at: Date.now() } satisfies FlowRow);
      return { url: url.href };
    },
    /** The flow's end: its code redeemed and the tokens kept, or why not. The flow kept the definition it started with. */
    async finish(input: { state: string; code?: string; error?: string }): Promise<{ ok: true } | { error: string }> {
      const flow = await get<FlowRow>(`flow:${input.state}`);
      drop(`flow:${input.state}`);
      if (!flow || Date.now() - flow.at > OAUTH_FLOW_MS) return { error: "expired" };
      // As it was kept: a flow a build before this one began kept it unchecked.
      const def = oauthDefinition(flow.def);
      if (typeof def === "string") return { error: "failed" };
      const fail = async (error: string) => (await put(`error:${keyOf(def)}`, error), { error });
      if (typeof input.error === "string") return fail(input.error === "access_denied" ? "denied" : "failed");
      const client = await clientOf(def);
      if (!client || client.id !== flow.client || client.generation !== flow.generation || typeof input.code !== "string") return fail("failed");
      const { ok, answer } = await exchange(def, client, { grant_type: "authorization_code", code: input.code, redirect_uri: flow.redirect, code_verifier: flow.verifier }).catch(() => ({ ok: false, answer: {} as Record<string, unknown> }));
      if (!ok || typeof answer.access_token !== "string") return fail(REFUSED.has(answer.error) ? "refused" : "failed");
      // Not compared as written, because each provider writes what it gave in its own way: GitHub with commas between,
      // Microsoft in its own capitals and without offline_access (a refresh token says it was given), Google with URLs for
      // email and profile. Both sides are split alike: an app may hold a comma list in one entry, as Slack wants it.
      if (typeof answer.scope === "string") {
        const scopesIn = (text: string) => text.toLowerCase().split(/[ ,]/);
        const got = new Set(scopesIn(answer.scope + (answer.refresh_token ? " offline_access" : "")));
        if (def.token === "https://github.com/login/oauth/access_token") includeGitHubScopes(got);
        if (!scopesIn(def.scopes.join(" ")).every((s) => !s || got.has(s) || got.has(`https://www.googleapis.com/auth/userinfo.${s}`))) return fail("scope");
      }
      const tokens = {
        ...given(answer),
        client: client.id,
        generation: client.generation,
        token: def.token,
        ...(def.revoke ? { revoke: def.revoke } : {}),
        scopes: def.scopes,
      } satisfies Tokens;
      if (client.own && !(await stillKept(def, client))) {
        if (def.revoke) await revoke(def.revoke, tokens);
        return { error: "failed" };
      }
      await put(`tokens:${keyOf(def)}`, tokens);
      drop(`error:${keyOf(def)}`);
      return { ok: true };
    },
    /** Whether a sign-in at this token URL was kept, with any client. It may have run out since: state() tells. */
    keptAt: (token: string) => host.rows.names(`tokens:${token}\n`).length > 0,
    /** Forgets the sign-in, and ends it at its provider when the definition names where. */
    async signOut(raw: unknown): Promise<void> {
      const def = checked(raw);
      const t = await get<Tokens>(`tokens:${keyOf(def)}`);
      drop(`tokens:${keyOf(def)}`);
      drop(`error:${keyOf(def)}`);
      if (t && def.revoke) await revoke(def.revoke, t);
    },
    /**
     * Ends this file's sign-ins with the forgotten client at their providers (revokeOf), whatever the account.
     */
    async signOutClient(raw: unknown): Promise<void> {
      const { account: _, ...def } = checked(raw);
      const mine = (kind: string) => host.rows.names(`${kind}:${keyOf(def)}`).filter((name) => name === `${kind}:${keyOf(def)}` || name.startsWith(`${kind}:${keyOf(def)}\n`));
      for (const name of mine("error")) drop(name);
      const kept = await Promise.all(mine("tokens").map(async (name) => ({ name, t: await get<Tokens>(name) })));
      for (const { name } of kept) drop(name);
      await Promise.all(kept.map(({ t }) => t && revokeOf(t)).map((url, i) => url && revoke(url, kept[i]!.t!)));
    },
    /**
     * Every sign-in of the file, which is being deleted: no app names them, so each is ended where its row says (revokeOf). A row goes only once
     * its provider said it ended the sign-in: when the deletion stops and is tried again, the rest is tried again too, and
     * counted. One that can't be read, or says nowhere to end it, counts as not ended.
     */
    async signOutAll(): Promise<{ ended: number; failed: number }> {
      let ended = 0;
      let failed = 0;
      for (const name of host.rows.names("tokens:")) {
        const t = await get<Tokens>(name);
        const url = t && revokeOf(t);
        if (t && url && (await revoke(url, t))) {
          drop(name);
          ended++;
        } else failed++;
      }
      return { ended, failed };
    },
    /**
     * env.alto.oauth(def).token()'s answer: a fresh access token, refreshed when under a minute is left (one refresh at a
     * time), or none: not signed in, or it ran out and can't be renewed. `refused`: what token() throws in the app (a
     * definition that is none, a provider that refuses for now). An answer, not a throw: the fault is not the host's.
     */
    async token(raw: unknown): Promise<{ token?: string } | { refused: string }> {
      try {
        return { token: await tokenOf(checked(raw)) };
      } catch (e) {
        if (e instanceof Refused) return { refused: e.message };
        throw e;
      }
    },
    /**
     * Takes over the rows a build before this one kept in the app's own storage, sealed with the app's sealing key
     * `oldKey` (base64url): each that opens is sealed anew and kept here. A row both have keeps the later write, so a
     * sign-in made under that build after a revert isn't lost to an older one here. One that doesn't open is nobody's any more.
     * The app could write such rows: none is taken that says it is from later than now, is of no kind there is, or is
     * longer than a real one, and none past MOST_ROWS in all.
     */
    async adopt(rows: unknown, oldKey: string | undefined): Promise<void> {
      if (!Array.isArray(rows) || !oldKey) return;
      const key = await crypto.subtle.importKey("raw", unb64url(oldKey), "AES-GCM", false, ["decrypt"]);
      for (const row of rows.slice(0, 4 * MOST_ROWS) as Partial<OldSignInRow>[]) {
        if (!row || typeof row.name !== "string" || typeof row.value !== "string" || typeof row.at !== "number" || row.value.length > OLD_ROW_CHARS) continue;
        if (!/^(tokens|flow|error):/.test(row.name) || row.name.length > NAME_CHARS || !(row.at >= 0 && row.at <= Date.now())) continue;
        if (row.name.startsWith("flow:") && row.at < Date.now() - OAUTH_FLOW_MS) continue;
        const value = await open(key, `appos-oauth:${row.name}`, row.value);
        if (value === undefined) continue;
        const sealed = await seal(row.name, value);
        const kept = host.rows.get(row.name);
        // Looked at again after the awaits above: other calls ran meanwhile.
        if (kept ? kept.at < row.at : host.rows.names("").length < MOST_ROWS) host.rows.put(row.name, { value: sealed, at: row.at });
      }
      pruneFlows();
    },
  };
}
