// A person's custom connections (workers/cloud/integrations/connections/connections.ts): servers they chose, each with a key they typed or a
// sign-in Alto ran there itself (MCP's OAuth: a public PKCE client registered for that one connection), and the
// requests made through them. Alto Cloud keeps them in the person's ConnectionsAccount (connections/account.ts); a
// host keeps them from the host kit on its own database. What differs is the CustomPlace: the rows, how a credential is
// sealed, and where a connection's traffic may go. No Workers imports.
//
// Rows: "custom-row:<id>" (one per connection), "custom-states" (sign-ins in progress), "uses:<id>" and "former:<id>"
// (who of a file's members called through one added for a file).
import { randomId } from "../../b64";
import { SESSION_APP } from "../../agents/sessions/protocol";
import type { Kv } from "../../files/sharing/agent-grants";
import {
  AGENT_CALL_MS,
  ANSWER_MS,
  CONNECT_TTL_MS,
  CUSTOM,
  CUSTOM_ID,
  MAX_CUSTOM,
  MAX_KEY_CHARS,
  MAX_LABEL_CHARS,
  Refusal,
  SIGN_IN_MS,
  answerOf,
  asRefused,
  checkCustomRequest,
  customRefusal,
  needsRefresh,
  noAnswer,
  parseCustomUrl,
  textAnswer,
  withCredential,
  type ConnectionInfo,
  type ConnectionResult,
  type ConnectionUse,
  type CustomSummary,
  type Refused,
  type StreamedResult,
  type Tokens,
} from "./connections";

/** How long a server gets to answer one token's revocation. */
const REVOKE_MS = 10_000;

/** The most people one connection's uses name: a file's member limit. The one whose last call is oldest goes first. */
const MAX_USERS = 100;

/** A credential as sealed: AES-GCM's iv and ciphertext. A place may keep more beside them (Cloud: ai-keys.ts Sealed). */
export interface Sealed {
  iv: string;
  ct: string;
}

/** Where a person's custom connections are kept, and how their traffic goes out. */
export interface CustomPlace {
  kv: Kv;
  /**
   * Seals a credential bound to `bound` (and, the place's own part, to the person), so a ciphertext opens only as that
   * connection of that person; open undoes it, and throws for one bound otherwise.
   */
  seal(bound: string, plain: string): Promise<Sealed>;
  open(bound: string, sealed: Sealed): Promise<string>;
  /** Whether credentials can be kept here now (Cloud: its sealing secret is set). */
  configured(): boolean;
  /**
   * fetch for a connection's own traffic (its server, and its authorization server while signing in), never following
   * a redirect, which comes back as the answer. It throws a Refusal ("host") for an address it won't reach: Cloud's
   * reaches public https hosts only.
   */
  egress(url: URL, init: RequestInit): Promise<Response>;
  /** Whether `agent` is still connected to its session: asked where its call waited for the connection's sign-in. Absent: egress asks. */
  connected?(agent: SessionAgent): Promise<boolean>;
}

/** An agent of a session (SessionCore), by its grant there. */
export interface SessionAgent {
  session: string;
  grant: string;
}

/** Who calls through a connection: an app (by its DID, or SESSION_APP for agent sessions), and for a LiveWorker, its file. */
export interface CustomCaller {
  app: string;
  /** What the app's signed manifest declares (alto.connections): custom connections only when it declares custom. */
  declared: { custom?: boolean } | undefined;
  /** The file whose LiveWorker calls; absent for the app's page, which uses its own person's connections. */
  liveWorker?: string;
  /** With liveWorker: the person whose request the call is for, counted on a custom connection's uses (#noteUse). */
  by?: { id: string; name?: string };
  /** With SESSION_APP: the agent whose call it is; none for the session's own. */
  agent?: SessionAgent;
}

/** A custom connection to add: for an app, and for one of its files when a LiveWorker is to use it. */
export interface CustomInput {
  app: string;
  liveWorker?: string;
  url: string;
  label?: string;
}

/** A custom connection's own row: "custom-row:<id>". */
export const CUSTOM_ROW = "custom-row:";

interface CustomRow extends CustomSummary {
  /** auth "key": the key. auth "oauth": an OAuthSecret as JSON. */
  secret?: Sealed;
  /** When its person signed in again (renew). A refresh begun before that keeps nothing. */
  renewed?: number;
}

/** A custom connection's sign-in: its tokens, and what refreshing them takes. */
interface OAuthSecret {
  tokens: Tokens;
  /** The authorization server, its metadata as discovered, and Alto's client there (registered for this connection). */
  issuer: string;
  metadata?: Record<string, unknown>;
  client: Record<string, unknown>;
  resource?: string;
}

interface CustomState extends CustomInput {
  /** The connection this sign-in is for, when it renews one. */
  renew?: string;
  at: number;
  redirectUri: string;
  /** An OAuthSecret without tokens, and the PKCE verifier, as JSON. */
  secret: Sealed;
}

const labelOf = (label: unknown, url: URL) => (typeof label === "string" && label.trim() ? [...label.trim()].slice(0, MAX_LABEL_CHARS).join("") : url.hostname);

export class CustomConnections {
  readonly #place: CustomPlace;
  /** One refresh at a time per sign-in of a connection (refreshKey): parallel calls near a token's end share it. */
  #refreshing = new Map<string, Promise<Tokens>>();

  constructor(place: CustomPlace) {
    this.#place = place;
  }

  get #kv() {
    return this.#place.kv;
  }

  /** Every custom connection, in the order they were added (their `at`), as Settings shows them: never a credential. */
  summaries(): CustomSummary[] {
    return this.#custom().map(({ secret: _s, ...shown }) => {
      const uses = this.#kv.get<Record<string, ConnectionUse>>(`uses:${shown.id}`);
      const former = this.#kv.get<number>(`former:${shown.id}`);
      return { ...shown, ...(uses ? { uses } : {}), ...(former ? { former } : {}) };
    });
  }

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

  /** The place's egress as the MCP SDK's OAuth calls take it, each within SIGN_IN_MS. */
  #sdkFetch = (input: string | URL, init?: RequestInit) => this.#place.egress(new URL(String(input)), { ...init, signal: AbortSignal.timeout(SIGN_IN_MS) });

  #checkInput(input: CustomInput): { url: URL } {
    if (!this.#place.configured()) throw customRefusal("not-configured");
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
      ...(secret !== undefined ? { secret: await this.#place.seal(`${CUSTOM}:${id}`, secret) } : {}),
    };
    this.#putCustom(id, row);
    const { secret: _s, ...shown } = row;
    return shown;
  }

  /** Whether the server at `url` signs people in itself (MCP's OAuth), so Alto's dialog offers that before a key. */
  async probe(url: string): Promise<{ oauth: boolean; signIn?: string } | Refused> {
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

  /** Adds a custom connection with the key the person typed into Alto's dialog, or with none. */
  async add(input: CustomInput, key?: string): Promise<CustomSummary | Refused> {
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
   * Alto there as a public client for this one connection, and answers the authorize URL with a PKCE challenge and
   * a state only finish() here accepts, once, for 10 minutes.
   */
  async start(input: CustomInput, redirectUri: string, signIn?: string): Promise<{ url: string } | Refused> {
    try {
      return await this.#start(input, this.#checkInput(input).url, redirectUri, { signIn });
    } catch (e) {
      return asRefused(e);
    }
  }

  /**
   * Starts a new sign-in for connection `id` of `app`, at the server that signed it in before. finish() puts it in the
   * old one's place: the connection keeps its id, and with it its limits and whatever a session keeps of it (its alias,
   * the position of its events). Until then, and if it is never finished, the old one stays.
   */
  async renew(id: string, app: string, redirectUri: string): Promise<{ url: string } | Refused> {
    try {
      const row = this.#customRow(id);
      if (!row || row.app !== app) throw customRefusal("not-found");
      if (row.auth !== "oauth" || !row.secret) throw customRefusal("bad-request", `${row.label} has no sign-in to renew.`);
      const { issuer, metadata } = JSON.parse(await this.#place.open(`${CUSTOM}:${id}`, row.secret)) as OAuthSecret;
      // The page the person signed in at (start took none without): the same host again, or it is added anew.
      const signIn = new URL(String(metadata?.authorization_endpoint ?? issuer)).hostname;
      const { url, label, liveWorker } = row;
      return await this.#start({ app, url, label, ...(liveWorker ? { liveWorker } : {}) }, new URL(url), redirectUri, { renew: id, issuer, signIn });
    } catch (e) {
      return asRefused(e);
    }
  }

  async #start(input: CustomInput, url: URL, redirectUri: string, expect: { signIn?: string; issuer?: string; renew?: string }): Promise<{ url: string }> {
    const sdk = await import("@modelcontextprotocol/client");
    const fetchFn = this.#sdkFetch;
    let info;
    try {
      info = await sdk.discoverOAuthServerInfo(url, { fetchFn });
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw customRefusal("unavailable", `${url.hostname} doesn't say how to sign in. Use a key instead.`);
    }
    // A renewal goes where the person signed in before: a server that now names another place is added anew, on purpose.
    if (expect.issuer !== undefined && info.authorizationServerUrl !== expect.issuer) {
      throw customRefusal("bad-request", `${url.hostname} now signs people in at ${new URL(info.authorizationServerUrl).hostname}, not where this connection was signed in. Add the connection again.`);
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
        clientMetadata: { client_name: "Alto", redirect_uris: [redirectUri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" },
        fetchFn,
      });
    } catch (e) {
      if (e instanceof Refusal) throw e;
      throw customRefusal("unavailable", `${url.hostname} didn't register Alto for a sign-in: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}. Use a key instead.`);
    }
    const state = randomId(24);
    const { authorizationUrl, codeVerifier } = await sdk.startAuthorization(info.authorizationServerUrl, { metadata, clientInformation: client, redirectUrl: redirectUri, state, resource });
    if (authorizationUrl.protocol !== "https:") throw customRefusal("bad-request", `${url.hostname}'s sign-in page isn't https.`);
    // The person agreed to sign in where the dialog said (probe), or did before (renew): a server that now names another is refused.
    if (expect.signIn !== undefined && authorizationUrl.hostname !== expect.signIn) throw customRefusal("bad-request", `${url.hostname} now signs people in at ${authorizationUrl.hostname}, not ${expect.signIn}. Add the connection again.`);
    const pending = { issuer: info.authorizationServerUrl, metadata, client, resource, codeVerifier };
    const secret = await this.#place.seal(`custom-state:${state}`, JSON.stringify(pending));
    // Read with nothing awaited before it is written: one that was finished or cancelled meanwhile stays gone.
    const now = Date.now();
    const states = Object.fromEntries(Object.entries(this.#kv.get<Record<string, CustomState>>("custom-states") ?? {}).filter(([, s]) => now - s.at < CONNECT_TTL_MS));
    states[state] = {
      app: input.app,
      ...(input.liveWorker ? { liveWorker: input.liveWorker } : {}),
      url: url.href,
      ...(input.label ? { label: input.label } : {}),
      ...(expect.renew ? { renew: expect.renew } : {}),
      at: now,
      redirectUri,
      secret,
    };
    this.#kv.put("custom-states", states);
    return { url: authorizationUrl.href };
  }

  /** Ends that sign-in before it is finished: what comes back for `state` finds nothing. False: there was none, as it is being finished already, ran out, or is another account's. */
  cancel(state: string): boolean {
    const states = this.#kv.get<Record<string, CustomState>>("custom-states") ?? {};
    if (!Object.hasOwn(states, state)) return false;
    delete states[state];
    this.#kv.put("custom-states", states);
    return true;
  }

  /** Finishes that sign-in with the code and state the server sent the browser back with: the connection, added or renewed. */
  async finish(code: string, state: string, iss?: string): Promise<CustomSummary | Refused> {
    try {
      const states = this.#kv.get<Record<string, CustomState>>("custom-states") ?? {};
      const s = Object.hasOwn(states, state) ? states[state] : undefined;
      delete states[state];
      this.#kv.put("custom-states", states);
      if (!s || Date.now() - s.at > CONNECT_TTL_MS) throw customRefusal("bad-request", "That sign-in was cancelled, ran out, or isn't this account's. Start it again.");
      const url = s.renew ? new URL(s.url) : this.#checkInput(s).url;
      const { codeVerifier, ...kept } = JSON.parse(await this.#place.open(`custom-state:${state}`, s.secret)) as Omit<OAuthSecret, "tokens"> & { codeVerifier: string };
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
        throw customRefusal("unavailable", `${url.hostname} didn't finish the sign-in: ${e instanceof Error ? e.message.slice(0, 200) : "no answer"}.`);
      }
      const secret: OAuthSecret = { ...kept, tokens: tokensOf(got) };
      return s.renew ? await this.#renewed(s.renew, secret) : await this.#add(s, url, "oauth", JSON.stringify(secret));
    } catch (e) {
      return asRefused(e);
    }
  }

  /** Connection `id` with its new sign-in, and the old one's tokens ended where they were issued. */
  async #renewed(id: string, secret: OAuthSecret): Promise<CustomSummary> {
    const sealed = await this.#place.seal(`${CUSTOM}:${id}`, JSON.stringify(secret));
    const row = this.#customRow(id);
    if (!row) {
      // Removed meanwhile: the new sign-in is kept nowhere.
      await this.#revoke(secret, secret.tokens);
      throw customRefusal("not-found");
    }
    const { secret: old, signedOut: _, ...shown } = row;
    this.#putCustom(id, { ...shown, secret: sealed, renewed: Date.now() });
    // The new one is in place: a refresh of the old one under way ends its own tokens (#customAccess).
    const was = old && (await this.#place.open(`${CUSTOM}:${id}`, old).then((plain) => JSON.parse(plain) as OAuthSecret, () => undefined));
    if (was) await this.#revoke(was, was.tokens);
    return shown;
  }

  /**
   * Removes a custom connection: its key or tokens are gone from here, so its next call fails "not-found", and a
   * sign-in's tokens are ended at the server that issued them (#revoke). From an app's page (`app` given) only one
   * added for that app goes; from a file (`liveWorker` given too) only one added for that file. `ended`, for a sign-in:
   * whether the server said it ended it.
   */
  async remove(id: string, app?: string, liveWorker?: string): Promise<{ removed: boolean; app?: string; liveWorker?: string; ended?: boolean }> {
    const row = this.#customRow(id);
    if (!row || (app !== undefined && row.app !== app) || (liveWorker !== undefined && row.liveWorker !== liveWorker)) return { removed: false };
    this.#putCustom(id, undefined);
    this.#kv.delete(`uses:${id}`);
    this.#kv.delete(`former:${id}`);
    let ended: boolean | undefined;
    if (row.auth === "oauth" && row.secret) {
      // A refresh under way finishes first: it finds the row gone and ends the tokens it got (#customAccess).
      const refreshing = this.#refreshing.get(refreshKey(row));
      await refreshing?.catch(() => undefined);
      const secret = await this.#place.open(`${CUSTOM}:${id}`, row.secret).then((plain) => JSON.parse(plain) as OAuthSecret, () => undefined);
      const took = secret !== undefined && (await this.#revoke(secret, secret.tokens));
      // How the refresh's own tokens ended, nobody hears.
      ended = took && !refreshing;
    }
    return { removed: true, app: row.app, ...(row.liveWorker ? { liveWorker: row.liveWorker } : {}), ...(ended === undefined ? {} : { ended }) };
  }

  /**
   * Ends a sign-in's tokens where they were issued (RFC 7009): the refresh token, then the access token, posted to the
   * authorization server's revocation_endpoint as the public client that got them. Best effort: a server that names
   * no such endpoint, doesn't answer in 10 seconds or refuses keeps its tokens until they run out by themselves;
   * Alto has deleted its copies either way. Answers whether the server took every one.
   */
  async #revoke(secret: OAuthSecret, tokens: Tokens): Promise<boolean> {
    const endpoint = secret.metadata?.revocation_endpoint;
    const client = secret.client.client_id;
    if (typeof endpoint !== "string" || !URL.canParse(endpoint) || typeof client !== "string") return false;
    let ended = true;
    const hints: [string, string | undefined][] = [
      ["refresh_token", tokens.refresh],
      ["access_token", tokens.access],
    ];
    for (const [hint, token] of hints) {
      if (!token) continue;
      try {
        const res = await this.#place.egress(new URL(endpoint), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
          body: new URLSearchParams({ token, token_type_hint: hint, client_id: client }).toString(),
          signal: AbortSignal.timeout(REVOKE_MS),
        });
        if (!res.ok) ended = false;
        await res.body?.cancel().catch(() => {});
      } catch {
        // Best effort: the next token still gets its try.
        ended = false;
      }
    }
    return ended;
  }

  /** A custom connection's access token, refreshed first when it is near its end (or is the one the server `refused`, with a 401). */
  async #customAccess(row: CustomRow, refused?: string): Promise<string | undefined> {
    if (!row.secret) return undefined;
    const plain = await this.#place.open(`${CUSTOM}:${row.id}`, row.secret);
    if (row.auth !== "oauth") return plain;
    const secret = JSON.parse(plain) as OAuthSecret;
    const force = secret.tokens.access === refused;
    if (!force && !needsRefresh(secret.tokens)) return secret.tokens.access;
    if (!secret.tokens.refresh) {
      if (force) throw this.#signInOver(row);
      return secret.tokens.access;
    }
    // One sign-in's: a call with the new one never gets what a refresh of the old one brings.
    const key = refreshKey(row);
    let refreshing = this.#refreshing.get(key);
    if (!refreshing) {
      // Another call's refresh may have ended while this one was opened: its refresh token is spent.
      const now = this.#customRow(row.id);
      if (now?.secret && now.renewed === row.renewed && now.secret.iv !== row.secret.iv) return this.#customAccess(now, refused);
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
          // Only the server's own word ends a sign-in: one it couldn't answer about is asked again at the next call.
          if (sdk.OAuthError.isInstance(e) && SIGN_IN_OVER.has(e.code)) throw this.#signInOver(row);
          throw customRefusal("unavailable", `${row.label}'s sign-in couldn't be refreshed just now. Try again.`);
        }
        const tokens = tokensOf(got);
        const sealed = await this.#place.seal(`${CUSTOM}:${row.id}`, JSON.stringify({ ...secret, tokens }));
        const now = this.#customRow(row.id);
        if (now && now.renewed === row.renewed) this.#putCustom(row.id, { ...now, secret: sealed });
        // Removed or signed in again meanwhile: what this got is kept nowhere, and ends with the sign-in it is of.
        else await this.#revoke(secret, tokens);
        return tokens;
      })().finally(() => this.#refreshing.delete(key));
      this.#refreshing.set(key, refreshing);
    }
    return (await refreshing).access;
  }

  /**
   * One more call through connection `id` from its file, for `by`: what its adder sees in Settings of who spends their
   * key. Written before the call goes out, while the row is surely there, so remove never leaves one behind.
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
   * `user` left the file connection `id` is for: their entry goes, its calls join `former`, so if they come back they
   * start from none.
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

  /**
   * One call through custom connection `id`, for a caller that declares custom connections and that it was added for,
   * with its key or sign-in added: the server's answer, or a refusal.
   */
  async call(caller: CustomCaller, id: unknown, request: unknown): Promise<ConnectionResult> {
    return textAnswer(await this.stream(caller, id, request));
  }

  /** call(), with the answer's body still arriving, for a place that passes it on (textAnswer reads it). */
  async stream(caller: CustomCaller, id: unknown, request: unknown): Promise<StreamedResult> {
    try {
      if (typeof id !== "string" || !CUSTOM_ID.test(id)) throw customRefusal("not-found");
      return await this.#call(caller, id, request);
    } catch (e) {
      return asRefused(e);
    }
  }

  async #call(caller: CustomCaller, id: string, request: unknown): Promise<StreamedResult> {
    if (!caller.declared?.custom) throw customRefusal("not-declared");
    const row = this.#customRow(id);
    // Another app's, another file's, removed, or never there: all the same to the caller.
    if (!row || row.app !== caller.app || (caller.liveWorker !== undefined && row.liveWorker !== caller.liveWorker)) throw customRefusal("not-found");
    const req = checkCustomRequest(request, row.url);
    if (caller.liveWorker !== undefined && caller.by) this.#noteUse(id, caller.by);
    // A server's MCP session is its sign-in's: a server may run a call as whoever began the session it names. One begun
    // before the person signed in again, as somebody else perhaps, never reaches the server: it is gone (404, MCP's
    // word for a session to begin anew), for every agent session that has the connection open.
    const session = req.headers.get(MCP_SESSION);
    const gone = (by: CustomRow) => session !== null && !session.startsWith(sessionMark(by));
    const send = async (by: CustomRow, token: string | undefined) => {
      const headers = withCredential(req.url, [new URL(row.url).hostname], req.headers, token);
      if (session !== null) headers.set(MCP_SESSION, session.slice(sessionMark(by).length));
      try {
        return await this.#place.egress(req.url, { method: req.method, headers, body: req.body, signal: AbortSignal.timeout(caller.agent ? AGENT_CALL_MS : ANSWER_MS) });
      } catch (e) {
        if (e instanceof Refusal) throw e;
        throw noAnswer(req.method);
      }
    };
    if (gone(row)) return sessionGone(req.method);
    /** Renewing the sign-in can outlast the agent's connection to its session, which was asked before. */
    const stillIn = async () => {
      if (caller.agent && (await this.#place.connected?.(caller.agent)) === false) throw customRefusal("not-found", "This agent was disconnected from the session.");
    };
    let by = row;
    const used = await this.#customAccess(by);
    if (this.#customRow(id)?.secret?.iv !== row.secret?.iv) await stillIn();
    let res = await send(by, used);
    // A sign-in's token the server no longer takes: one refresh, then the person signs in again.
    if (res.status === 401 && row.auth === "oauth") {
      await res.body?.cancel().catch(() => {});
      // Read again: another call may have refreshed meanwhile, spending the refresh token this row holds. Then its new
      // token is tried as it is; only one still the same is refreshed.
      const now = this.#customRow(id);
      if (!now) throw customRefusal("not-found");
      // Signed in again since: so is the session this names from before.
      if (gone(now)) return sessionGone(req.method);
      by = now;
      // By the token, not by the row: a place may seal the same sign-in anew (CustomPlace open).
      const renewed = await this.#customAccess(by, used);
      await stillIn();
      res = await send(by, renewed);
      if (res.status === 401) {
        await res.body?.cancel().catch(() => {});
        throw this.#signInOver(by);
      }
    }
    if (by.signedOut) this.#noteSignedOut(by, undefined);
    const answer = await answerOf(req.method, res, () => true);
    const began = answer.headers[MCP_SESSION];
    if (began) answer.headers[MCP_SESSION] = sessionMark(by) + began;
    return { ok: answer };
  }

  /** The server no longer takes this sign-in: kept, so that its person sees it before they look for why nothing works. */
  #signInOver(row: CustomRow): Refusal {
    this.#noteSignedOut(row, true);
    return signInAgain(row);
  }
  #noteSignedOut(row: CustomRow, over: true | undefined) {
    const now = this.#customRow(row.id);
    // Signed in again meanwhile, or removed: what this call found is of the sign-in before.
    if (!now || now.renewed !== row.renewed || now.signedOut === over) return;
    const { signedOut: _, ...rest } = now;
    this.#putCustom(row.id, over ? { ...rest, signedOut: over } : rest);
  }

  /** The custom connections `caller` may use: those added for its app (for a LiveWorker, for its file), when it declares them. */
  list(caller: CustomCaller): ConnectionInfo[] {
    if (!caller.declared?.custom) return [];
    return this.#custom()
      .filter((row) => row.app === caller.app && (caller.liveWorker === undefined || row.liveWorker === caller.liveWorker))
      .map((row) => ({ id: row.id, provider: CUSTOM, label: row.label, scopes: [], url: row.url }));
  }
}

const refreshKey = (row: CustomRow) => `${row.id} ${row.renewed ?? 0}`;
const MCP_SESSION = "mcp-session-id";
/**
 * What an MCP session id begun with a connection's sign-in starts with, here and not at the server: when the person
 * signed in again. Nothing for the first sign-in, so an id from before a renewal has no mark, or an older one.
 */
const sessionMark = (row: CustomRow) => (row.renewed === undefined ? "" : `${row.renewed}.`);
const sessionGone = (method: string): StreamedResult => ({ ok: { method, status: 404, headers: {}, body: null } });

/** What a server answers to a refresh of a sign-in that is over (RFC 6749, 5.2). */
const SIGN_IN_OVER = new Set<string>(["invalid_grant", "invalid_client", "unauthorized_client"]);

/** The server no longer takes a connection's sign-in: an agent session's is renewed in place, on the session's page (renew). */
const signInAgain = (row: CustomRow) =>
  row.app === SESSION_APP
    ? customRefusal("reconnect", `${row.label} no longer accepts its sign-in. Its person renews it in Alto, on this session's page, with Sign in again; an open connection then goes on where it stopped.`)
    : customRefusal("reconnect");

/** An OAuth token answer (RFC 6749) as Alto keeps tokens. */
function tokensOf(t: { access_token: string; expires_in?: number; refresh_token?: string }): Tokens {
  return {
    access: t.access_token,
    ...(typeof t.expires_in === "number" && t.expires_in > 0 ? { expiresAt: Date.now() + t.expires_in * 1000 } : {}),
    ...(t.refresh_token ? { refresh: t.refresh_token } : {}),
  };
}
