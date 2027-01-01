// One ConnectionsAccount Durable Object per signed-in user: their connections (workers/cloud/integrations/connections/connections.ts), each credential
// sealed, and which apps they allowed to use which. Every call an app makes through a connection runs here (call), so
// a token or key never leaves this object except as the Authorization of a request to its own connection's host
// (withCredential): no route returns one and nothing logs one.
//
// - A provider's sign-in (workers/cloud/integrations/connections/providers.ts; GitHub, an Atmosphere account): the tokens, who it is (for Settings),
//   and each app's decision { allowed, scopes }.
// - Custom connections: a server the person chose, with a key they typed or a sign-in Alto ran there (MCP's OAuth),
//   each added for one app, and for one of its files when a LiveWorker is to use it. Their rules and sign-in are
//   connections/custom.ts (which a host runs from the host kit too), over this object's rows, seal and egress.
//
// Credentials are AES-GCM encrypted with ALTO_AI_KEYS_SECRET (the cloud secret that seals AI keys), bound to the
// connection and the user's id ("github:<user>", "custom:<id>:<user>"), so a ciphertext opens only as that
// connection of that user.
//
// Storage. This object began as GithubAccount, so GitHub's rows keep their first names: "token", "who", "policies",
// "states". Another provider's are "<provider>:token" and so on (#key). Each custom connection is a row of its own,
// "custom-row:<id>"; their sign-ins in progress, "custom-states". The class is still bound as GithubAccount (workers/cloud/worker.ts).
import { loggedAlarm } from "../../alarm-error";
import { decide, forget, stricterGrant, wakeBy, type By, type Ledger } from "../../decided";
import { DurableObject } from "cloudflare:workers";
import { aiKeysSecret, markOf, openKey, sealKey, tallySealed, type Sealed, type SealedPlace, type SealedTally, type SealingEnv } from "../../ai-keys";
import {
  CUSTOM,
  Refusal,
  answerOf,
  asRefused,
  customRefusal,
  grantedScopes,
  textAnswer,
  type ConnectionInfo,
  type ConnectionResult,
  type Provider,
  type ProviderSession,
  type RefusalCode,
  type Refused,
  type SessionStore,
  type Who,
  type ConnectionPolicy,
  type ConnectionsSummary,
  type ConnectionUse,
  type CustomSummary,
  type ProviderSummary,
  type SharedSummary,
  type StreamedResult,
} from "./connections";
import { CUSTOM_ROW, CustomConnections, type CustomInput } from "./custom";
import { checkEgress } from "../../runtime/network/egress";
import { PROVIDERS, providerOf } from "./providers";
import { atprotoScope, type ConnectionsInfo } from "../../../../packages/app-bundle/src/swbn/manifest";
import { expandSet, type ExpandedSet } from "./atproto-sets";

/** How long a provider gets to end a sign-in the person disconnects. */
const END_MS = 10_000;

interface ConnectionsEnv extends SealingEnv {
  /** Each provider's own: its OAuth client's id and secret (Worker secrets). */
  [name: string]: unknown;
}

/** The most connections of other people's an account lists for its files. */
const MAX_SHARED = 1000;

/** What a provider's row is bound to, besides the person: "token" to the provider alone, as GitHub's always was. */
const boundOf = (p: Provider, name: "token" | "states") => (name === "token" ? p.id : `${p.id}:${name}`);

/** What one call of an app's carries besides the request. */
interface Caller {
  app: string;
  /** What the app's signed manifest declares (alto.connections). */
  declared: ConnectionsInfo | undefined;
  /** The file whose LiveWorker calls; absent for the app's page, which uses its own person's connections. */
  liveWorker?: string;
  /** With liveWorker: the person whose request the call is for, counted on a custom connection's uses (#noteUse). */
  by?: { id: string; name?: string };
  /** An agent session's: the agent whose call it is (CustomCaller). */
  agent?: { session: string; grant: string };
}

export type { CustomInput } from "./custom";

export class ConnectionsAccount extends DurableObject<ConnectionsEnv> {
  /** The person's custom connections (connections/custom.ts), over this account's rows, its seal and #egress. */
  #customs = new CustomConnections({
    kv: this.ctx.storage.kv,
    seal: (bound, plain) => this.#seal(bound, plain),
    open: (bound, sealed) => this.#open(bound, sealed, this.#customPlace(bound)),
    configured: () => !!aiKeysSecret(this.env),
    egress: (url, init) => this.#egress(url, init),
    connected: ({ session, grant }) => this.ctx.exports.AgentSession.getByName(session).connected(grant),
  });
  /** Each provider's sign-in (workers/cloud/integrations/connections/connections.ts ProviderSession), over this account's rows. */
  #sessions = new Map<string, ProviderSession>();

  get #kv() {
    return this.ctx.storage.kv;
  }

  /** Deletes all of it: the account is being deleted (operator.ts). */
  async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  #bind(user: string) {
    const had = this.#kv.get<string>("user");
    if (had && had !== user) throw new Error("ConnectionsAccount user mismatch");
    if (!had) this.#kv.put("user", user);
  }

  /** A provider's row: GitHub's keep the names they had before there were other providers. */
  #key(provider: string, name: "token" | "who" | "policies" | "states" | "decided" | "decided-by") {
    return provider === "github" ? name : `${provider}:${name}`;
  }

  async #seal(bound: string, plain: string): Promise<Sealed> {
    return sealKey(this.env, `${bound}:${this.#kv.get<string>("user")!}`, plain);
  }

  async #open(bound: string, sealed: Sealed, place?: SealedPlace): Promise<string> {
    return openKey(this.env, `${bound}:${this.#kv.get<string>("user")!}`, sealed, place);
  }

  /** Where a custom connection's credential is kept, by what it is bound to; none for a sign-in in progress (10 minutes). */
  #customPlace(bound: string): SealedPlace | undefined {
    if (!bound.startsWith(`${CUSTOM}:`)) return undefined;
    const key = CUSTOM_ROW + bound.slice(CUSTOM.length + 1);
    const row = () => this.#kv.get<{ secret?: Sealed }>(key);
    return { read: () => row()?.secret, write: (secret) => this.#kv.put(key, { ...row()!, secret }) };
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
    if (s || !aiKeysSecret(this.env)) return s;
    s = p.session(this.#store(p), this.env, this.#providerFetch);
    if (s) this.#sessions.set(p.id, s);
    return s;
  }

  /** A provider's fetch: to servers of the person's choice, under #egress's rules. */
  #providerFetch: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    return this.#egress(new URL(req.url), { method: req.method, headers: req.headers, body: req.body ? await req.arrayBuffer() : undefined, signal: req.signal });
  };

  /** Where one of its two rows is. GitHub's states from before they were sealed are none. */
  #place(p: Provider, name: "token" | "states"): SealedPlace {
    const key = this.#key(p.id, name);
    return {
      read: () => {
        const row = this.#kv.get<Sealed>(key);
        return typeof row?.iv === "string" && typeof row.ct === "string" ? row : undefined;
      },
      write: (sealed) => this.#kv.put(key, sealed),
    };
  }

  /** What is sealed here, by secret; `move`: sealed again first (operator.ts). Without custom connections' sign-ins under way, which last 10 minutes. */
  sealed(move: boolean): Promise<SealedTally> {
    const user = this.#kv.get<string>("user");
    if (!user) return tallySealed(this.env, [], move);
    const rows = Object.values(PROVIDERS).flatMap((p) => (["token", "states"] as const).map((name) => [boundOf(p, name), this.#place(p, name)] as const));
    const customs = [...this.#kv.list({ prefix: CUSTOM_ROW })].map(([key]) => `${CUSTOM}:${key.slice(CUSTOM_ROW.length)}`).map((bound) => [bound, this.#customPlace(bound)!] as const);
    return tallySealed(this.env, [...rows, ...customs].map(([bound, place]) => [`${bound}:${user}`, place] as const), move);
  }

  /** Its two rows, sealed (#session). */
  #store(p: Provider): SessionStore {
    const bound = (name: "token" | "states") => boundOf(p, name);
    const store: SessionStore = {
      get: async (name) => {
        const place = this.#place(p, name);
        const sealed = place.read();
        if (!sealed || !this.#kv.get<string>("user")) return undefined;
        return this.#open(bound(name), sealed, place);
      },
      row: (name) => {
        const sealed = this.#kv.get<Sealed>(this.#key(p.id, name));
        return sealed && markOf(sealed);
      },
      put: async (name, plain, over) => {
        const sealed = await this.#seal(bound(name), plain);
        if (over === undefined || store.row(name) === over) this.#kv.put(this.#key(p.id, name), sealed);
      },
      delete: (name) => void this.#kv.delete(this.#key(p.id, name)),
    };
    return store;
  }

  /** The sign-in gone: the provider stopped accepting it. Settings shows Connect again. */
  #forget(p: Provider) {
    this.#kv.delete(this.#key(p.id, "token"));
    this.#kv.delete(this.#key(p.id, "who"));
  }

  #policies(p: Provider) {
    return this.#kv.get<Record<string, ConnectionPolicy>>(this.#key(p.id, "policies")) ?? {};
  }

  /** The providers a sign-in is kept for, whatever else is: what an account's deletion has to end (operator.ts). */
  signedIn(): string[] {
    return Object.values(PROVIDERS).filter((p) => this.#store(p).row("token") !== undefined).map((p) => p.id);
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
      custom: this.#customs.summaries(),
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
  async startConnect(user: string, provider: string, redirectUri: string, account?: string): Promise<{ url: string } | Refused> {
    this.#bind(user);
    const p = providerOf(provider);
    if (!p) return { refused: "not-found", message: "No such provider." };
    const session = this.#session(p);
    if (!session) return { refused: "not-configured", message: p.refusals["not-configured"] };
    // What the apps the person allowed may use: a provider that asks for no more (atproto) asks for that.
    const scopes = Object.values(this.#policies(p)).flatMap((policy) => (policy.allowed ? policy.scopes : []));
    return session.start(redirectUri, account ?? "", scopes).then((url) => ({ url }), asRefused);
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
      this.#kv.put(this.#key(p.id, "who"), { ...who, at: Date.now() });
      return { login: who.login };
    } catch (e) {
      return asRefused(e);
    }
  }

  /** Disconnects: the provider ends Alto's authorization (best effort), and the token is gone from here either way. Answers why the provider's part failed, for the log. */
  async disconnect(provider: string): Promise<string | undefined> {
    const p = providerOf(provider);
    if (!p) return undefined;
    const signal = AbortSignal.timeout(END_MS);
    const late = new Promise<string>((ok) => signal.addEventListener("abort", () => ok(`no answer in ${END_MS / 1000} s`)));
    const session = this.#session(p);
    const had = this.#store(p).row("token") !== undefined;
    // Taken and forgotten before the provider is asked, so no call goes out with it and a new sign-in stays.
    const kept = session && this.#store(p).get("token");
    this.#forget(p);
    if (!had) return undefined;
    if (!session) return "Alto can't sign in there now";
    // The error's name only: its message may quote the token.
    return Promise.race([session.end(kept!, signal).catch((e) => (e instanceof Error ? e.name : "unknown")), late]);
  }

  /**
   * Sets (or with null, forgets: ask again) each app's decision at a provider, as the person made it at `at` on the
   * device `by`: only where it stands over the one held, as AiAccount setPolicies. Answers each app's decision as it
   * stands after.
   */
  setPolicies(user: string, provider: string, patch: Record<string, ConnectionPolicy | null>, at: number, by?: By): Record<string, ConnectionPolicy | null> {
    this.#bind(user);
    const p = providerOf(provider);
    if (!p) return {};
    const all = this.#policies(p);
    const ledger = this.#ledger(p.id);
    const out: Record<string, ConnectionPolicy | null> = {};
    for (const [did, policy] of Object.entries(patch)) {
      if (decide(ledger, did, { at, by }, stricterGrant(policy, all[did]))) {
        if (policy) all[did] = { allowed: policy.allowed, scopes: p.scopesOf(policy.scopes) };
        else delete all[did];
      }
      out[did] = all[did] ?? null;
    }
    this.#kv.put(this.#key(p.id, "policies"), all);
    this.#setLedger(p.id, ledger);
    this.ctx.waitUntil(this.tidy());
    return out;
  }

  #ledger(provider: string): Ledger {
    return { at: this.#kv.get<Record<string, number>>(this.#key(provider, "decided")) ?? {}, by: this.#kv.get<Record<string, By>>(this.#key(provider, "decided-by")) ?? {} };
  }
  #setLedger(provider: string, ledger: Ledger) {
    this.#kv.put(this.#key(provider, "decided"), ledger.at);
    this.#kv.put(this.#key(provider, "decided-by"), ledger.by);
  }
  /** Drops when and where decisions were made once that is past its use (decided.ts forget). */
  async tidy(): Promise<void> {
    const next = Object.keys(PROVIDERS).map((id) => {
      const ledger = this.#ledger(id);
      if (!this.#kv.get(this.#key(id, "decided"))) return Infinity;
      const more = forget(ledger, Date.now()) ?? Infinity;
      this.#setLedger(id, ledger);
      return more;
    });
    const at = Math.min(...next);
    await wakeBy(this.ctx.storage, Number.isFinite(at) ? at : undefined);
  }
  alarm(): Promise<void> {
    return loggedAlarm("ConnectionsAccount", () => this.tidy());
  }

  async #callProvider(p: Provider, caller: Caller, request: unknown): Promise<StreamedResult> {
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
    const req = await p.check(request, grantedScopes(declared, policy.scopes), who, this.#providerFetch);
    const { row } = this.#store(p);
    const was = row("token");
    const res = await session.send(req).catch((e) => {
      // The provider no longer takes the sign-in: it is gone here too, and the user connects again. A newer one stays.
      if (e instanceof Refusal && e.code === "reconnect" && [was, undefined].includes(row("token"))) this.#forget(p);
      throw e;
    });
    return { ok: await answerOf(req.method, res, p.answerHeader, () => refuse("too-large")) };
  }

  /** Each permission set among atproto `scopes`, taken apart for people (atproto-sets.ts), by scope; refused when one can't be read. */
  async atprotoSets(scopes: unknown): Promise<{ sets: Record<string, ExpandedSet> } | Refused> {
    const includes = (Array.isArray(scopes) ? scopes : []).filter((s): s is string => typeof s === "string" && atprotoScope(s)?.kind === "include").slice(0, 32);
    try {
      return { sets: Object.fromEntries(await Promise.all(includes.map(async (s) => [s, await expandSet(s, this.#providerFetch)] as const))) };
    } catch (e) {
      return asRefused(e);
    }
  }

  // --- Custom connections (connections/custom.ts)

  /**
   * fetch for a custom connection's own traffic (its server, and its authorization server while signing in): the
   * Gateway's rules for app code (workers/cloud/runtime/network/egress.ts: public https hosts only, never Alto's own or a private address),
   * and never a redirect, which comes back as the answer.
   */
  async #egress(url: URL, init: RequestInit): Promise<Response> {
    if (url.protocol !== "https:" || url.port !== "") throw customRefusal("host", "Connections reach https servers on port 443 only.");
    const verdict = await checkEgress(url, "public");
    if (!verdict.ok) throw customRefusal("host", verdict.message);
    return fetch(url, { ...init, redirect: "manual" });
  }

  /** Whether the server at `url` signs people in itself (MCP's OAuth), so Alto's dialog offers that before a key. */
  probeCustom(url: string): Promise<{ oauth: boolean; signIn?: string } | Refused> {
    return this.#customs.probe(url);
  }

  /** Adds a custom connection with the key the person typed into Alto's dialog, or with none. */
  addCustom(user: string, input: CustomInput, key?: string): Promise<CustomSummary | Refused> {
    this.#bind(user);
    return this.#customs.add(input, key);
  }

  /** Starts a sign-in at the connection's own server (MCP's OAuth): its authorize URL, for this user's finishCustom(). */
  startCustom(user: string, input: CustomInput, redirectUri: string, signIn?: string): Promise<{ url: string } | Refused> {
    this.#bind(user);
    return this.#customs.start(input, redirectUri, signIn);
  }

  /** Starts a new sign-in for one of this user's connections of `app`, which finishCustom() puts in the old one's place. */
  renewCustom(user: string, id: string, app: string, redirectUri: string): Promise<{ url: string } | Refused> {
    this.#bind(user);
    return this.#customs.renew(id, app, redirectUri);
  }

  /** Finishes that sign-in with the code and state the server sent the browser back with: the connection, added or renewed. */
  finishCustom(user: string, code: string, state: string, iss?: string): Promise<CustomSummary | Refused> {
    this.#bind(user);
    return this.#customs.finish(code, state, iss);
  }

  /** Ends that sign-in unfinished. Whether there was one. */
  cancelCustom(state: string): boolean {
    return this.#customs.cancel(state);
  }

  /** Removes a custom connection, its credential with it (a sign-in's tokens are ended where they were issued). */
  removeCustom(id: string, app?: string, liveWorker?: string): Promise<{ removed: boolean; app?: string; liveWorker?: string; ended?: boolean }> {
    return this.#customs.remove(id, app, liveWorker);
  }

  /**
   * `user` left the file connection `id` is for (AppRunner #setRole): their entry goes, its calls join `former`, so if
   * they come back they start from none. membersOnly does the same when Settings reads, for a leave this missed.
   */
  memberLeft(id: string, user: string) {
    this.#customs.memberLeft(id, user);
  }

  // --- For apps

  /**
   * One call of an app's through connection `id`: checked against what the app declares and what the user allowed
   * it, then made with the user's credential. A provider's id is its name ("github"). The answer's body is passed on as
   * it arrives (textAnswer reads it): this object serves all of the person's apps, and a few large answers collected
   * here at once would pass its 128 MB and end every call in it. Without `passOn` the body is text: a caller still on
   * the version before this, for the minutes after a deploy, can't read any other.
   */
  async call(caller: Caller, id: unknown, request: unknown, passOn?: true): Promise<StreamedResult | ConnectionResult> {
    const p = typeof id === "string" ? providerOf(id) : undefined;
    const r = p ? await this.#callProvider(p, caller, request).catch(asRefused) : await this.#customs.stream(caller, id, request);
    return passOn ? r : textAnswer(r, p?.refusals);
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
        out.push({ id: p.id, provider: p.id, label: who.login, scopes: grantedScopes(declared, policy.scopes), ...(who.url ? { url: who.url } : {}) });
      }
    }
    if (only !== "providers") out.push(...this.#customs.list(caller));
    return out;
  }
}

/** A policy as the shell sends it, or undefined. */
export function parseConnectionPolicy(v: unknown): ConnectionPolicy | null | undefined {
  if (v === null) return null;
  const p = v as { allowed?: unknown; scopes?: unknown } | undefined;
  if (typeof p?.allowed !== "boolean" || !Array.isArray(p.scopes)) return undefined;
  return { allowed: p.allowed, scopes: p.scopes.filter((s): s is string => typeof s === "string").slice(0, 32) };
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
