// One ConnectionsAccount Durable Object per signed-in user: their connections (workers/cloud/connections.ts), each credential
// sealed, and which apps they allowed to use which. Every call an app makes through a connection runs here (call), so
// a token or key never leaves this object except as the Authorization of a request to its own connection's host
// (withCredential): no route returns one and nothing logs one.
//
// - A provider's sign-in (workers/cloud/providers.ts; GitHub, an Atmosphere account): the tokens, who it is (for Settings),
//   and each app's decision { allowed, scopes }.
// - Custom connections: a server the person chose, with a key they typed or a sign-in appOS ran there (MCP's OAuth),
//   each added for one app, and for one of its files when a LiveWorker is to use it.
//
// Credentials are AES-GCM encrypted with APPOS_AI_KEYS_SECRET (the cloud secret that seals AI keys), bound to the
// connection and the user's id ("github:<user>", "custom:<id>:<user>"), so a ciphertext opens only as that
// connection of that user.
//
// Storage. This object began as GithubAccount, so GitHub's rows keep their first names: "token", "who", "policies",
// "states". Another provider's are "<provider>:token" and so on (#key). Each custom connection is a row of its own,
// "custom-row:<id>" (they were one value, "custom", which the constructor moves: a value has a size limit, and a
// refresh rewrote them all); their sign-ins in progress, "custom-states". The class is still bound as GithubAccount (workers/cloud/worker.ts).
import { randomId } from "./b64";
import { DurableObject, type DurableObjectState } from "cloudflare:workers";
import { keysKey, openKey, sealKey } from "./ai-keys";
import {
  CONNECT_TTL_MS,
  CUSTOM,
  CUSTOM_ANSWER_MS,
  CUSTOM_ID,
  MAX_CUSTOM,
  MAX_KEY_CHARS,
  MAX_LABEL_CHARS,
  Refusal,
  answerOf,
  asRefused,
  checkCustomRequest,
  customRefusal,
  grantedScopes,
  needsRefresh,
  parseCustomUrl,
  withCredential,
  type ConnectionInfo,
  type ConnectionResult,
  type GoogleOptions,
  type Provider,
  type ProviderSession,
  type RefusalCode,
  type SessionStore,
  type Tokens,
  type Who,
  type ConnectionPolicy,
  type ConnectionsSummary,
  type ConnectionUse,
  type CustomSummary,
  type ProviderSummary,
  type SharedSummary,
} from "./connections";
import { checkEgress } from "./egress";
import { googleScope } from "../dashboard/src/lib/swbn/manifest";
import { PROVIDERS, providerOf } from "./providers";
import type { ConnectionsInfo } from "../dashboard/src/lib/swbn/manifest";

interface ConnectionsEnv {
  APPOS_AI_KEYS_SECRET?: string;
  /** Each provider's own: its OAuth client's id and secret (Worker secrets). */
  [name: string]: unknown;
}

/** How long a server gets to answer one token's revocation. */
const REVOKE_MS = 10_000;

/** The most connections of other people's an account lists for its files. */
const MAX_SHARED = 1000;

/** The most people one connection's uses name: a file's member limit. The one whose last call is oldest goes first. */
const MAX_USERS = 100;

/** What one call of an app's carries besides the request. */
interface Caller {
  app: string;
  /** What the app's signed manifest declares (appos.connections). */
  declared: ConnectionsInfo | undefined;
  /** The file whose LiveWorker calls; absent for the app's page, which uses its own person's connections. */
  liveWorker?: string;
  /** With liveWorker: the person whose request the call is for, counted on a custom connection's uses (#noteUse). */
  by?: { id: string; name?: string };
}

/** A custom connection to add: for an app, and for one of its files when a LiveWorker is to use it. */
export interface CustomInput {
  app: string;
  liveWorker?: string;
  url: string;
  label?: string;
}

type Refused = { refused: RefusalCode; message: string };

/** A custom connection's own row: "custom-row:<id>". */
const CUSTOM_ROW = "custom-row:";

interface Sealed {
  iv: string;
  ct: string;
}

interface CustomRow extends CustomSummary {
  /** auth "key": the key. auth "oauth": an OAuthSecret as JSON. */
  secret?: Sealed;
}

/** A custom connection's sign-in: its tokens, and what refreshing them takes. */
interface OAuthSecret {
  tokens: Tokens;
  /** The authorization server, its metadata as discovered, and appOS's client there (registered for this connection). */
  issuer: string;
  metadata?: Record<string, unknown>;
  client: Record<string, unknown>;
  resource?: string;
}

interface CustomState extends CustomInput {
  at: number;
  redirectUri: string;
  /** An OAuthSecret without tokens, and the PKCE verifier, as JSON. */
  secret: Sealed;
}

const labelOf = (label: unknown, url: URL) => (typeof label === "string" && label.trim() ? [...label.trim()].slice(0, MAX_LABEL_CHARS).join("") : url.hostname);

export class ConnectionsAccount extends DurableObject<ConnectionsEnv> {
  /** One refresh at a time per connection: parallel calls near a token's end share it. */
  #refreshing = new Map<string, Promise<Tokens>>();
  /** Each provider's sign-in (workers/cloud/connections.ts ProviderSession), over this account's rows. */
  #sessions = new Map<string, ProviderSession>();

  constructor(ctx: DurableObjectState, env: ConnectionsEnv) {
    super(ctx, env);
    // Custom connections were one value, "custom", until Dec 13, 2026: an account holding it moves it to rows when it
    // starts. Delete this once no account can hold it.
    const old = ctx.storage.kv.get<Record<string, CustomRow>>("custom");
    if (old) {
      for (const r of Object.values(old)) ctx.storage.kv.put(CUSTOM_ROW + r.id, r);
      ctx.storage.kv.delete("custom");
    }
  }

  get #kv() {
    return this.ctx.storage.kv;
  }

  #bind(user: string) {
    const had = this.#kv.get<string>("user");
    if (had && had !== user) throw new Error("ConnectionsAccount user mismatch");
    if (!had) this.#kv.put("user", user);
  }

  /** A provider's row: GitHub's keep the names they had before there were other providers. */
  #key(provider: string, name: "token" | "who" | "policies" | "states" | "decided") {
    return provider === "github" ? name : `${provider}:${name}`;
  }

  async #seal(bound: string, plain: string): Promise<Sealed> {
    return sealKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), `${bound}:${this.#kv.get<string>("user")!}`, plain);
  }

  async #open(bound: string, sealed: Sealed): Promise<string> {
    return openKey(await keysKey(this.env.APPOS_AI_KEYS_SECRET), `${bound}:${this.#kv.get<string>("user")!}`, sealed);
  }

  // --- Providers

  /**
   * The person's sign-in at `p`, or undefined while this cloud can't sign people in there. Its two rows are sealed
   * like every credential here: "token" bound to the provider, as GitHub's always was, and "states" to
   * "<provider>:states" (GitHub's states from before they were sealed read as none). A provider that reaches servers
   * of the person's choice does so under #egress's rules.
   */
  #session(p: Provider): ProviderSession | undefined {
    let s = this.#sessions.get(p.id);
    if (s || !this.env.APPOS_AI_KEYS_SECRET) return s;
    const bound = (name: "token" | "states") => (name === "token" ? p.id : `${p.id}:${name}`);
    const store: SessionStore = {
      get: async (name) => {
        const sealed = this.#kv.get<Sealed>(this.#key(p.id, name));
        if (typeof sealed?.iv !== "string" || typeof sealed.ct !== "string" || !this.#kv.get<string>("user")) return undefined;
        return this.#open(bound(name), sealed);
      },
      put: async (name, plain, current) => {
        const sealed = await this.#seal(bound(name), plain);
        if (current && !current()) throw new Refusal("denied", "This sign-in changed. Try again.");
        this.#kv.put(this.#key(p.id, name), sealed);
      },
      delete: (name) => void this.#kv.delete(this.#key(p.id, name)),
    };
    s = p.session(store, this.env, async (input, init) => {
      const req = new Request(input, init);
      return this.#egress(new URL(req.url), { method: req.method, headers: req.headers, body: req.body ? await req.arrayBuffer() : undefined, signal: req.signal });
    });
    if (s) this.#sessions.set(p.id, s);
    return s;
  }

  /** The sign-in gone: the provider stopped accepting it. Settings shows Connect again. */
  #forget(p: Provider) {
    this.#kv.delete(this.#key(p.id, "token"));
    this.#kv.delete(this.#key(p.id, "who"));
  }

  #policies(p: Provider) {
    return this.#kv.get<Record<string, ConnectionPolicy>>(this.#key(p.id, "policies")) ?? {};
  }

  #providerSummary(p: Provider): ProviderSummary {
    const who = this.#kv.get<Who & { at: number }>(this.#key(p.id, "who"));
    return {
      configured: !!this.#session(p),
      connected: who && this.#kv.get(this.#key(p.id, "token")) ? who : null,
      apps: this.#policies(p),
      ...p.extras?.(this.env),
    };
  }

  /**
   * Everything here for Settings. A file's custom connection carries its uses as stored: the shell route passes each
   * through membersOnly with the file's members now, so someone who left shows only in `former`.
   */
  summary(): ConnectionsSummary {
    return {
      providers: Object.fromEntries(Object.values(PROVIDERS).map((p) => [p.id, this.#providerSummary(p)])),
      custom: this.#custom().map(({ secret: _s, ...shown }) => {
        const uses = this.#kv.get<Record<string, ConnectionUse>>(`uses:${shown.id}`);
        const former = this.#kv.get<number>(`former:${shown.id}`);
        return { ...shown, ...(uses ? { uses } : {}), ...(former ? { former } : {}) };
      }),
      shared: Object.values(this.#shared()),
    };
  }

  #shared() {
    return this.#kv.get<Record<string, SharedSummary>>("shared") ?? {};
  }

  /** Someone added a connection for a file of this person's (AppRunner platformConnectionBind): Settings lists it. */
  noteShared(entry: SharedSummary) {
    const all = this.#shared();
    if (!all[entry.id] && Object.keys(all).length >= MAX_SHARED) return;
    this.#kv.put("shared", { ...all, [entry.id]: entry });
  }

  /** That connection is off the file (removed, or its adder lost their role there). */
  forgetShared(id: string) {
    const all = this.#shared();
    if (!all[id]) return;
    delete all[id];
    this.#kv.put("shared", all);
  }

  /**
   * Starts a sign-in: the provider's authorize URL, with a state only this user's finishConnect() accepts, once, for
   * 10 minutes. `account` is who to sign in as, where the provider must be told (atproto: the person's handle).
   */
  async startConnect(user: string, provider: string, redirectUri: string, account?: string, options?: GoogleOptions): Promise<{ url: string } | Refused> {
    this.#bind(user);
    const p = providerOf(provider);
    if (!p) return { refused: "not-found", message: "No such provider." };
    const session = this.#session(p);
    if (!session) return { refused: "not-configured", message: p.refusals["not-configured"] };
    return session.start(redirectUri, account ?? "", options).then((url) => ({ url }), asRefused);
  }

  /** Finishes a sign-in with the code and state (and iss, when it names itself) the provider sent the browser back with. */
  async finishConnect(user: string, provider: string, code: string, state: string, iss?: string): Promise<{ login: string } | Refused> {
    this.#bind(user);
    const p = providerOf(provider);
    if (!p) return { refused: "not-found", message: "No such provider." };
    const session = this.#session(p);
    if (!session) return { refused: "not-configured", message: p.refusals["not-configured"] };
    try {
      const who = await session.finish(new URLSearchParams({ code, state, ...(iss ? { iss } : {}) }));
      if (p.id === "google") this.#kv.delete("google:policies");
      this.#kv.put(this.#key(p.id, "who"), { ...who, at: Date.now() });
      return { login: who.login };
    } catch (e) {
      return asRefused(e);
    }
  }

  /** Disconnects: the provider ends appOS's authorization (best effort), and the token is gone from here either way. */
  async disconnect(provider: string): Promise<{ revoked: boolean }> {
    const p = providerOf(provider);
    if (!p) return { revoked: false };
    const ending = this.#session(p)?.end();
    if (p.id === "google") {
      this.#forget(p);
      this.#kv.delete("google:states");
      this.#kv.delete("google:policies");
    }
    const revoked = (await ending?.catch(() => false)) ?? false;
    if (p.id !== "google") this.#forget(p);
    return { revoked };
  }

  /**
   * Sets (or with null, forgets: ask again) each app's decision at a provider, as the person made it at `at`: only
   * where that is later than the one held, as AiAccount setPolicies. Answers each app's decision as it stands after.
   */
  setPolicies(user: string, provider: string, patch: Record<string, ConnectionPolicy | null>, at: number): Record<string, ConnectionPolicy | null> {
    this.#bind(user);
    const p = providerOf(provider);
    if (!p) return {};
    const all = this.#policies(p);
    const decided = this.#kv.get<Record<string, number>>(this.#key(p.id, "decided")) ?? {};
    const out: Record<string, ConnectionPolicy | null> = {};
    const who = p.id === "google" ? this.#kv.get<Who & { at: number }>("google:who") : undefined;
    for (const [did, policy] of Object.entries(patch)) {
      // An old tab or offline outbox must never grant access to a replacement account.
      const scope = googleScope(did);
      const valid = p.id !== "google" || !policy?.allowed ||
        (who && policy.connectedAt === who.at && policy.scopes.length === 1 && policy.scopes[0] === scope && who.scopes?.includes(scope));
      const applied = valid && at > (decided[did] ?? 0);
      if (applied) {
        if (policy) all[did] = { allowed: policy.allowed, scopes: p.scopesOf(policy.scopes) };
        else delete all[did];
        decided[did] = at;
      }
      out[did] = all[did] ?? null;
    }
    this.#kv.put(this.#key(p.id, "policies"), all);
    this.#kv.put(this.#key(p.id, "decided"), decided);
    return out;
  }

  async #callProvider(p: Provider, caller: Caller, request: unknown): Promise<ConnectionResult> {
    const refuse = (code: RefusalCode) => new Refusal(code, p.refusals[code]);
    const session = this.#session(p);
    if (!session) throw refuse("not-configured");
    const declared = (caller.declared as Record<string, { scopes?: string[] } | undefined> | undefined)?.[p.id]?.scopes;
    if (!declared?.length) throw refuse("not-declared");
    const policy = this.#policies(p)[caller.app];
    const who = this.#kv.get<Who>(this.#key(p.id, "who"));
    if (!who || !this.#kv.get(this.#key(p.id, "token"))) throw refuse("not-connected");
    if (!policy) throw refuse("ask");
    if (!policy.allowed) throw refuse("denied");
    const scopes = grantedScopes(declared, policy.scopes);
    if (p.id === "google" && (!caller.liveWorker || !scopes.includes(googleScope(caller.app)))) throw refuse("no-caller");
    const res = await session.send(p.check(request, scopes, who)).catch((e) => {
      // The provider no longer takes the sign-in: it is gone here too, and the user connects again.
      if (e instanceof Refusal && e.code === "reconnect") {
        this.#forget(p);
        if (p.id === "google") this.#kv.delete("google:policies");
      }
      throw e;
    });
    return { ok: await answerOf(res, p.answerHeader, () => refuse("too-large")) };
  }

  // --- Custom connections

  /** Every custom connection, in the order they were added (their `at`): Settings and connections.list() show it so. */
  #custom(): CustomRow[] {
    return [...this.#kv.list<CustomRow>({ prefix: CUSTOM_ROW })].map(([, row]) => row).sort((a, b) => a.at - b.at);
  }
  #customRow(id: string): CustomRow | undefined {
    return this.#kv.get<CustomRow>(CUSTOM_ROW + id);
  }
  /** Writes one custom connection; undefined removes it. */
  #putCustom(id: string, row: CustomRow | undefined) {
    if (row) this.#kv.put(CUSTOM_ROW + id, row);
    else this.#kv.delete(CUSTOM_ROW + id);
  }

  /**
   * fetch for a custom connection's own traffic (its server, and its authorization server while signing in): the
   * Gateway's rules for app code (workers/cloud/egress.ts: public https hosts only, never appOS's own or a private address),
   * and never a redirect, which comes back as the answer.
   */
  async #egress(url: URL, init: RequestInit): Promise<Response> {
    if (url.protocol !== "https:" || url.port !== "") throw customRefusal("host", "Connections reach https servers on port 443 only.");
    const verdict = await checkEgress(url, "public");
    if (!verdict.ok) throw customRefusal("host", verdict.message);
    return fetch(url, { ...init, redirect: "manual" });
  }

  /** #egress as the MCP SDK's OAuth calls take it. */
  #sdkFetch = (input: string | URL, init?: RequestInit) => this.#egress(new URL(String(input)), init ?? {});

  #checkInput(input: CustomInput): { url: URL } {
    if (!this.env.APPOS_AI_KEYS_SECRET) throw customRefusal("not-configured");
    const url = parseCustomUrl(input.url);
    if (!url) throw customRefusal("bad-request", "A connection's address is an https URL, such as https://mcp.example.com/mcp.");
    if (this.#custom().length >= MAX_CUSTOM) throw customRefusal("bad-request", `An account keeps at most ${MAX_CUSTOM} connections. Remove one in Settings.`);
    return { url };
  }

  async #add(input: CustomInput, url: URL, auth: CustomRow["auth"], secret?: string): Promise<CustomSummary> {
    const id = `c_${randomId(24)}`;
    const row: CustomRow = {
      id,
      label: labelOf(input.label, url),
      url: url.href,
      auth,
      app: input.app,
      ...(input.liveWorker ? { liveWorker: input.liveWorker } : {}),
      at: Date.now(),
      ...(secret !== undefined ? { secret: await this.#seal(`${CUSTOM}:${id}`, secret) } : {}),
    };
    this.#putCustom(id, row);
    const { secret: _s, ...shown } = row;
    return shown;
  }

  /** Whether the server at `url` signs people in itself (MCP's OAuth), so appOS's dialog offers that before a key. */
  async probeCustom(url: string): Promise<{ oauth: boolean; signIn?: string } | Refused> {
    try {
      const parsed = parseCustomUrl(url);
      if (!parsed) throw customRefusal("bad-request", "A connection's address is an https URL.");
      const { discoverOAuthServerInfo } = await import("@modelcontextprotocol/client");
      const info = await discoverOAuthServerInfo(parsed, { fetchFn: this.#sdkFetch }).catch((e) => {
        if (e instanceof Refusal) throw e;
        return undefined;
      });
      const endpoint = info?.authorizationServerMetadata?.authorization_endpoint;
      // Where the person will sign in, which the dialog names: the server picks its authorization server, which may
      // be another service's.
      const signIn = typeof endpoint === "string" && URL.canParse(endpoint) ? new URL(endpoint).hostname : undefined;
      return { oauth: !!signIn, ...(signIn ? { signIn } : {}) };
    } catch (e) {
      return asRefused(e);
    }
  }

  /** Adds a custom connection with the key the person typed into appOS's dialog, or with none. */
  async addCustom(user: string, input: CustomInput, key?: string): Promise<CustomSummary | Refused> {
    this.#bind(user);
    try {
      const { url } = this.#checkInput(input);
      if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > MAX_KEY_CHARS || /[\r\n\0]/.test(key))) {
        throw customRefusal("bad-request", `A key is one line of at most ${MAX_KEY_CHARS} characters.`);
      }
      return await this.#add(input, url, key === undefined ? "none" : "key", key?.trim());
    } catch (e) {
      return asRefused(e);
    }
  }

  /**
   * Starts a sign-in at the connection's own server (MCP's OAuth): discovers its authorization server, registers
   * appOS there as a public client for this one connection, and answers the authorize URL with a PKCE challenge and
   * a state only this user's finishCustom() accepts, once, for 10 minutes.
   */
  async startCustom(user: string, input: CustomInput, redirectUri: string, signIn?: string): Promise<{ url: string } | Refused> {
    this.#bind(user);
    try {
      const { url } = this.#checkInput(input);
      const sdk = await import("@modelcontextprotocol/client");
      const fetchFn = this.#sdkFetch;
      let info;
      try {
        info = await sdk.discoverOAuthServerInfo(url, { fetchFn });
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw customRefusal("unavailable", `${url.hostname} doesn't say how to sign in. Use a key instead.`);
      }
      const metadata = info.authorizationServerMetadata;
      if (!metadata?.authorization_endpoint) throw customRefusal("bad-request", `${url.hostname} offers no sign-in. Use a key instead.`);
      // The resource the token is for, always (RFC 8707): the server's own name for itself when it is this server, else
      // its address. An authorization server the app's server names may be another service's: without it, that
      // service's token for its own API would go to the app's server.
      const named = info.resourceMetadata?.resource;
      const resource = typeof named === "string" && URL.canParse(named) && new URL(named).origin === url.origin ? named : url.href;
      let client;
      try {
        client = await sdk.registerClient(info.authorizationServerUrl, {
          metadata,
          clientMetadata: { client_name: "appOS", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
          fetchFn,
        });
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw customRefusal("unavailable", `${url.hostname} didn't register appOS for a sign-in: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}. Use a key instead.`);
      }
      const state = randomId(24);
      const { authorizationUrl, codeVerifier } = await sdk.startAuthorization(info.authorizationServerUrl, { metadata, clientInformation: client, redirectUrl: redirectUri, state, resource });
      if (authorizationUrl.protocol !== "https:") throw customRefusal("bad-request", `${url.hostname}'s sign-in page isn't https.`);
      // The person agreed to sign in where the dialog said (probeCustom): a server that now names another is refused.
      if (signIn !== undefined && authorizationUrl.hostname !== signIn) throw customRefusal("bad-request", `${url.hostname} now signs people in at ${authorizationUrl.hostname}, not ${signIn}. Add the connection again.`);
      const now = Date.now();
      const states = Object.fromEntries(Object.entries(this.#kv.get<Record<string, CustomState>>("custom-states") ?? {}).filter(([, s]) => now - s.at < CONNECT_TTL_MS));
      const pending = { issuer: info.authorizationServerUrl, metadata, client, resource, codeVerifier };
      states[state] = {
        app: input.app,
        ...(input.liveWorker ? { liveWorker: input.liveWorker } : {}),
        url: url.href,
        ...(input.label ? { label: input.label } : {}),
        at: now,
        redirectUri,
        secret: await this.#seal(`custom-state:${state}`, JSON.stringify(pending)),
      };
      this.#kv.put("custom-states", states);
      return { url: authorizationUrl.href };
    } catch (e) {
      return asRefused(e);
    }
  }

  /** Finishes that sign-in with the code and state the server sent the browser back with: the connection, added. */
  async finishCustom(user: string, code: string, state: string, iss?: string): Promise<CustomSummary | Refused> {
    this.#bind(user);
    try {
      const states = this.#kv.get<Record<string, CustomState>>("custom-states") ?? {};
      const s = states[state];
      delete states[state];
      this.#kv.put("custom-states", states);
      if (!s || Date.now() - s.at > CONNECT_TTL_MS) throw customRefusal("bad-request", "That sign-in expired or isn't this account's. Add the connection again.");
      const { url } = this.#checkInput(s);
      const { codeVerifier, ...kept } = JSON.parse(await this.#open(`custom-state:${state}`, s.secret)) as Omit<OAuthSecret, "tokens"> & { codeVerifier: string };
      const sdk = await import("@modelcontextprotocol/client");
      let got;
      try {
        got = await sdk.exchangeAuthorization(kept.issuer, {
          metadata: kept.metadata as never,
          clientInformation: kept.client as never,
          authorizationCode: code,
          ...(iss ? { iss } : {}),
          codeVerifier,
          redirectUri: s.redirectUri,
          ...(kept.resource ? { resource: kept.resource } : {}),
          fetchFn: this.#sdkFetch,
        });
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw customRefusal("unavailable", `${url.hostname} refused the sign-in: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}.`);
      }
      const secret: OAuthSecret = { ...kept, tokens: tokensOf(got) };
      return await this.#add(s, url, "oauth", JSON.stringify(secret));
    } catch (e) {
      return asRefused(e);
    }
  }

  /**
   * Removes a custom connection: its key or tokens are gone from here, so its next call fails "not-found", and a
   * sign-in's tokens are ended at the server that issued them (#revoke). From an app's page (`app` given) only one
   * added for that app goes; from a file (`liveWorker` given too) only one added for that file.
   */
  async removeCustom(id: string, app?: string, liveWorker?: string): Promise<{ removed: boolean; app?: string; liveWorker?: string }> {
    const row = this.#customRow(id);
    if (!row || (app !== undefined && row.app !== app) || (liveWorker !== undefined && row.liveWorker !== liveWorker)) return { removed: false };
    this.#putCustom(id, undefined);
    this.#kv.delete(`uses:${id}`);
    this.#kv.delete(`former:${id}`);
    if (row.auth === "oauth" && row.secret) {
      // A refresh under way finishes first, so the tokens it gets are ended too (it finds the row gone).
      const late = await this.#refreshing.get(id)?.catch(() => undefined);
      const secret = await this.#open(`${CUSTOM}:${id}`, row.secret).then((plain) => JSON.parse(plain) as OAuthSecret, () => undefined);
      if (secret) await this.#revoke(secret, late ?? secret.tokens);
    }
    return { removed: true, app: row.app, ...(row.liveWorker ? { liveWorker: row.liveWorker } : {}) };
  }

  /**
   * Ends a sign-in's tokens where they were issued (RFC 7009): the refresh token, then the access token, posted to the
   * authorization server's revocation_endpoint as the public client that got them. Best effort: a server that names
   * no such endpoint, doesn't answer in 10 seconds or refuses keeps its tokens until they run out by themselves;
   * appOS has deleted its copies either way.
   */
  async #revoke(secret: OAuthSecret, tokens: Tokens): Promise<void> {
    const endpoint = secret.metadata?.revocation_endpoint;
    const client = secret.client.client_id;
    if (typeof endpoint !== "string" || !URL.canParse(endpoint) || typeof client !== "string") return;
    const hints: [string, string | undefined][] = [
      ["refresh_token", tokens.refresh],
      ["access_token", tokens.access],
    ];
    for (const [hint, token] of hints) {
      if (!token) continue;
      try {
        const res = await this.#egress(new URL(endpoint), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({ token, token_type_hint: hint, client_id: client }).toString(),
          signal: AbortSignal.timeout(REVOKE_MS),
        });
        await res.body?.cancel().catch(() => {});
      } catch {
        // Best effort: the next token still gets its try.
      }
    }
  }

  /** A custom connection's access token, refreshed first when it is near its end (or when the server said 401: `force`). */
  async #customAccess(row: CustomRow, force = false): Promise<string | undefined> {
    if (!row.secret) return undefined;
    const plain = await this.#open(`${CUSTOM}:${row.id}`, row.secret);
    if (row.auth !== "oauth") return plain;
    const secret = JSON.parse(plain) as OAuthSecret;
    if (!force && !needsRefresh(secret.tokens)) return secret.tokens.access;
    if (!secret.tokens.refresh) {
      if (force) throw customRefusal("reconnect");
      return secret.tokens.access;
    }
    let refreshing = this.#refreshing.get(row.id);
    if (!refreshing) {
      refreshing = (async () => {
        const sdk = await import("@modelcontextprotocol/client");
        let got;
        try {
          got = await sdk.refreshAuthorization(secret.issuer, {
            metadata: secret.metadata as never,
            clientInformation: secret.client as never,
            refreshToken: secret.tokens.refresh!,
            ...(secret.resource ? { resource: secret.resource } : {}),
            fetchFn: this.#sdkFetch,
          });
        } catch (e) {
          if (e instanceof Refusal) throw e;
          throw customRefusal("reconnect");
        }
        const tokens = tokensOf(got);
        const sealed = await this.#seal(`${CUSTOM}:${row.id}`, JSON.stringify({ ...secret, tokens }));
        // Removed meanwhile: its new tokens are kept nowhere, and removeCustom, which waits for this, ends them.
        const now = this.#customRow(row.id);
        if (now) this.#putCustom(row.id, { ...now, secret: sealed });
        return tokens;
      })().finally(() => this.#refreshing.delete(row.id));
      this.#refreshing.set(row.id, refreshing);
    }
    return (await refreshing).access;
  }

  /**
   * One more call through connection `id` from its file, for `by`: what its adder sees in Settings of who spends their
   * key. Written before the call goes out, while the row is surely there, so removeCustom never leaves one behind.
   */
  #noteUse(id: string, by: { id: string; name?: string }) {
    const uses = this.#kv.get<Record<string, ConnectionUse>>(`uses:${id}`) ?? {};
    const was = uses[by.id];
    const name = by.name ?? was?.name;
    uses[by.id] = { ...(name ? { name } : {}), calls: (was?.calls ?? 0) + 1, last: Date.now() };
    const ids = Object.keys(uses);
    if (ids.length > MAX_USERS) delete uses[ids.reduce((a, b) => (uses[a]!.last <= uses[b]!.last ? a : b))];
    this.#kv.put(`uses:${id}`, uses);
  }

  /**
   * `user` left the file connection `id` is for (AppRunner #setRole): their entry goes, its calls join `former`, so if
   * they come back they start from none. membersOnly does the same when Settings reads, for a leave this missed.
   */
  memberLeft(id: string, user: string) {
    const uses = this.#kv.get<Record<string, ConnectionUse>>(`uses:${id}`);
    const was = uses?.[user];
    if (!was || !this.#customRow(id)) return;
    delete uses[user];
    if (Object.keys(uses).length) this.#kv.put(`uses:${id}`, uses);
    else this.#kv.delete(`uses:${id}`);
    this.#kv.put(`former:${id}`, (this.#kv.get<number>(`former:${id}`) ?? 0) + was.calls);
  }

  async #callCustom(caller: Caller, id: string, request: unknown): Promise<ConnectionResult> {
    if (!caller.declared?.custom) throw customRefusal("not-declared");
    const row = this.#customRow(id);
    // Another app's, another file's, removed, or never there: all the same to the caller.
    if (!row || row.app !== caller.app || (caller.liveWorker !== undefined && row.liveWorker !== caller.liveWorker)) throw customRefusal("not-found");
    const req = checkCustomRequest(request, row.url);
    if (caller.liveWorker !== undefined && caller.by) this.#noteUse(id, caller.by);
    const send = async (token: string | undefined) => {
      const headers = withCredential(req.url, [new URL(row.url).hostname], req.headers, token);
      try {
        return await this.#egress(req.url, { method: req.method, headers, body: req.body, signal: AbortSignal.timeout(CUSTOM_ANSWER_MS) });
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw customRefusal("unavailable");
      }
    };
    let res = await send(await this.#customAccess(row));
    // A sign-in's token the server no longer takes: one refresh, then the person signs in again.
    if (res.status === 401 && row.auth === "oauth") {
      await res.body?.cancel().catch(() => {});
      // Read again: another call may have refreshed meanwhile, spending the refresh token this row holds. Then its new
      // token is tried as it is; only a row still the same is refreshed.
      const now = this.#customRow(id);
      if (!now) throw customRefusal("not-found");
      // By value: each read parses a new object. A seal takes a fresh iv, so iv and ct change with every refresh.
      const same = now.secret?.iv === row.secret?.iv && now.secret?.ct === row.secret?.ct;
      res = await send(await this.#customAccess(now, same));
      if (res.status === 401) {
        await res.body?.cancel().catch(() => {});
        throw customRefusal("reconnect");
      }
    }
    try {
      return { ok: await answerOf(res, () => true) };
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw customRefusal("unavailable");
    }
  }

  // --- For apps

  /**
   * One call of an app's through connection `id`: checked against what the app declares and what the user allowed
   * it, then made with the user's credential. A provider's id is its name ("github").
   */
  async call(caller: Caller, id: unknown, request: unknown): Promise<ConnectionResult> {
    try {
      const p = typeof id === "string" ? providerOf(id) : undefined;
      if (p) return await this.#callProvider(p, caller, request);
      if (typeof id !== "string" || !CUSTOM_ID.test(id)) throw customRefusal("not-found");
      return await this.#callCustom(caller, id, request);
    } catch (e) {
      return asRefused(e);
    }
  }

  /**
   * The connections `caller` may use now: each provider it declares that the user connected and allowed it, and the
   * custom ones added for it (for a LiveWorker, for its file).
   */
  list(caller: Caller, only?: "providers" | "custom"): ConnectionInfo[] {
    const out: ConnectionInfo[] = [];
    if (only !== "custom") {
      for (const p of Object.values(PROVIDERS)) {
        const declared = (caller.declared as Record<string, { scopes?: string[] } | undefined> | undefined)?.[p.id]?.scopes;
        const policy = this.#policies(p)[caller.app];
        const who = this.#kv.get<Who>(this.#key(p.id, "who"));
        if (!declared?.length || !policy?.allowed || !who || !this.#kv.get(this.#key(p.id, "token"))) continue;
        if (p.id === "google" && (!caller.liveWorker || !grantedScopes(declared, policy.scopes).includes(googleScope(caller.app)))) continue;
        out.push({ id: p.id, provider: p.id, label: who.login, scopes: grantedScopes(declared, policy.scopes), ...(who.url ? { url: who.url } : {}) });
      }
    }
    if (only !== "providers" && caller.declared?.custom) {
      for (const row of this.#custom()) {
        if (row.app !== caller.app || (caller.liveWorker !== undefined && row.liveWorker !== caller.liveWorker)) continue;
        out.push({ id: row.id, provider: CUSTOM, label: row.label, scopes: [], url: row.url });
      }
    }
    return out;
  }
}

/** An OAuth token answer (RFC 6749) as appOS keeps tokens. */
function tokensOf(t: { access_token: string; expires_in?: number; refresh_token?: string }): Tokens {
  return {
    access: t.access_token,
    ...(typeof t.expires_in === "number" && t.expires_in > 0 ? { expiresAt: Date.now() + t.expires_in * 1000 } : {}),
    ...(t.refresh_token ? { refresh: t.refresh_token } : {}),
  };
}

/** A policy as the shell sends it, or undefined. */
export function parseConnectionPolicy(v: unknown): ConnectionPolicy | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown; scopes?: unknown; connectedAt?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean" || !Array.isArray(p.scopes)) return undefined;
  return { allowed: p.allowed, ...(typeof p.connectedAt === "number" ? { connectedAt: p.connectedAt } : {}), scopes: p.scopes.filter((s): s is string => typeof s === "string").slice(0, 32) };
}

/**
 * A file's connection as its adder may see it, given the file's `members` now (owner included): the entries of people
 * no longer among them leave, their calls added to `former`. Without `members` (the file didn't answer), no one is
 * named, so a person who left is never shown by mistake.
 */
export function membersOnly(c: CustomSummary, members: readonly string[] | undefined): CustomSummary {
  if (!c.uses) return c;
  const { uses, former = 0, ...rest } = c;
  const kept: Record<string, ConnectionUse> = {};
  let left = 0;
  for (const [id, u] of Object.entries(uses)) {
    if (members?.includes(id)) kept[id] = u;
    else if (members) left += u.calls;
  }
  const total = former + left;
  return { ...rest, ...(Object.keys(kept).length ? { uses: kept } : {}), ...(total ? { former: total } : {}) };
}
