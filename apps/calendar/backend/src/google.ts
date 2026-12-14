// Google Calendar through a Google OAuth client, read-only (calendar.readonly), as Mail reads Gmail (apps/mail). The
// client is the app's publisher's when it set one (its server secrets GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET,
// `appos secrets`), the same code on every host; else the person's own ("bring your own"): a Web application OAuth
// client in their own Google Cloud project (Calendar API on, themselves a test user, Calendar's relay's /callback as its
// redirect URI). Either way the sign-in, and the tokens, are this file's own.
//
// Sign-in: always through Calendar's DBCR relay (appOS workers/relay), authorization code with PKCE S256 and the client
// secret, scope calendar.readonly only, redeemed here, server side. start() makes the PKCE secret and a claim state,
// kept here for 10 minutes, and gives the page Google's sign-in URL; the page takes the tab to the relay
// (appos.relay.start), and back in Calendar claims the code from the relay's frame (appos.relay.claim), which hands it
// to Calendar's origin only, with this claim state and a hash of the sign-in URL it went to; finish({ code, state,
// authorize_hash }) redeems it only when that URL is the one made here. The relay is Calendar's own (appos.relay.url(),
// from its DID, which the page passes to start), or the one the publisher's client registered: its GOOGLE_REDIRECT_URI,
// https://<relay>/callback. GOOGLE_AUTHORIZE_URL swaps Google's sign-in page, for a test against a fake Google.
//
// Kept in this file, each sealed in the vault (vault.ts), never returned to the page or logged: the person's client
// secret, the refresh and access tokens, the sign-in in progress. The publisher's client is never kept: it stays in the
// app's secrets. Disconnect revokes the refresh token at Google and deletes it all.
import type { Vault } from "./vault";

export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://www.googleapis.com/calendar/v3";
const PENDING_MS = 10 * 60_000;
const CLIENT_ID = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;

/** An error whose message is fine to show the person (no event in it). */
export class CalendarError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Where the sign-in keeps its sealed values (the file's SQLite). */
export interface SealedStore {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  delete(name: string): void;
}

export interface GoogleStatus {
  /** The OAuth client: the publisher's (`publisher`), or the one the person gave. */
  client?: { id: string; publisher?: true };
  /** The publisher's client's redirect URI, a relay's /callback; without one, Calendar's own relay's (appos.relay.url()). */
  redirectUri?: string;
  /** The relay the publisher's client signs in through: the redirect's origin. */
  relay?: string;
  /** Signed in: which account. */
  account?: string;
  /** No vault on this host (CALENDAR_VAULT_KEY unset): nothing secret can be kept here. */
  noVault?: true;
}

type Client = { id: string; secret: string };
/** The publisher's client, from the app's server secrets, with the relay callback it registered, if not Calendar's own. */
export type PublisherClient = Client & { redirect?: string; authorize?: string };
type Tokens = { refresh: string; access?: string; expires: number; account: string; client: string };
/** `authorizeHash`: base64url SHA-256 of the sign-in URL handed to the relay, which hands it back with the code. */
type Pending = { verifier: string; state: string; at: number; redirect: string; authorizeHash: string };

/** A relay's callback: https://<host>/callback (http on 127.0.0.1 for a local relay), nothing else. */
const relayCallback = (raw: string) => {
  const u = URL.parse(raw);
  const ok = u && !u.hash && !u.search && !u.username && u.pathname === "/callback" && (u.protocol === "https:" || (u.protocol === "http:" && u.hostname === "127.0.0.1"));
  return ok ? u.href : undefined;
};

/** The publisher's Google client from the app's env (its server secrets), or undefined when it set none. */
export function publisherClient(env: Record<string, unknown>): PublisherClient | undefined {
  const id = typeof env.GOOGLE_CLIENT_ID === "string" ? env.GOOGLE_CLIENT_ID.trim() : "";
  const secret = typeof env.GOOGLE_CLIENT_SECRET === "string" ? env.GOOGLE_CLIENT_SECRET.trim() : "";
  if (!CLIENT_ID.test(id) || !secret) return undefined;
  const raw = typeof env.GOOGLE_REDIRECT_URI === "string" ? env.GOOGLE_REDIRECT_URI.trim() : "";
  const rawAuthorize = typeof env.GOOGLE_AUTHORIZE_URL === "string" ? env.GOOGLE_AUTHORIZE_URL.trim() : "";
  const authorize = rawAuthorize && URL.canParse(rawAuthorize) ? rawAuthorize : undefined;
  if (!raw) return { id, secret, ...(authorize && { authorize }) };
  const redirect = relayCallback(raw);
  return redirect ? { id, secret, redirect, ...(authorize && { authorize }) } : undefined;
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256 = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const randomText = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

export class GoogleAccount {
  constructor(
    private readonly store: SealedStore,
    private readonly vault: Vault | undefined,
    private readonly publisher?: PublisherClient,
    private readonly fetcher: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  /** The client a sign-in uses: the publisher's, else the person's own (through Calendar's own relay). */
  async #client(): Promise<(Client & { redirect?: string; authorize?: string; publisher?: true }) | undefined> {
    if (this.publisher) return { ...this.publisher, publisher: true };
    return this.#read<Client>("client");
  }

  /** The sign-in, when it is the current client's (one made with another client is over). */
  async #tokens(): Promise<Tokens | undefined> {
    const tokens = await this.#read<Tokens>("tokens");
    const client = await this.#client();
    return tokens && client && tokens.client === client.id ? tokens : undefined;
  }

  async #read<T>(name: string): Promise<T | undefined> {
    const sealed = this.store.get(name);
    if (!sealed || !this.vault) return undefined;
    const text = await this.vault.open(`google:${name}`, sealed);
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }

  async #write(name: string, value: unknown) {
    if (!this.vault) throw new CalendarError("no-vault", "This host keeps no secrets for Calendar (its CALENDAR_VAULT_KEY isn't set), so it can't keep a Google sign-in.");
    this.store.set(name, await this.vault.seal(`google:${name}`, JSON.stringify(value)));
  }

  async status(): Promise<GoogleStatus> {
    if (!this.vault) return { noVault: true };
    const client = await this.#client();
    const tokens = await this.#tokens();
    return {
      ...(client && { client: { id: client.id, ...(client.publisher && { publisher: true as const }) }, ...(client.redirect && { redirectUri: client.redirect, relay: new URL(client.redirect).origin }) }),
      ...(tokens && { account: tokens.account }),
    };
  }

  /** The person's OAuth client. A new one signs the old sign-in out. Not while the publisher gives one. */
  async setClient(id: unknown, secret: unknown) {
    if (this.publisher) throw new CalendarError("invalid", "This copy of Calendar signs in with its publisher's Google client.");
    const cid = typeof id === "string" ? id.trim() : "";
    const sec = typeof secret === "string" ? secret.trim() : "";
    if (!CLIENT_ID.test(cid)) throw new CalendarError("invalid", "The client ID looks like 1234567890-abc….apps.googleusercontent.com.");
    if (sec.length < 10 || sec.length > 200 || /\s/.test(sec)) throw new CalendarError("invalid", "Paste the client secret as Google shows it.");
    await this.disconnect();
    await this.#write("client", { id: cid, secret: sec } satisfies Client);
  }

  /**
   * A new sign-in through a relay: its PKCE secret and claim state kept here for 10 minutes, and Google's sign-in URL
   * the page hands the relay (appos.relay.start), which sets its redirect_uri and state. The relay is the publisher's
   * client's, else `ownRelay`, Calendar's own (the page's appos.relay.url()). The verifier never leaves this file.
   */
  async start(ownRelay?: unknown): Promise<{ relay: string; authorize: string; claimState: string }> {
    const client = await this.#client();
    if (!client) throw new CalendarError("no-client", "Add your Google OAuth client first.");
    const redirect = client.redirect ?? (typeof ownRelay === "string" ? relayCallback(`${ownRelay.replace(/\/+$/, "")}/callback`) : undefined);
    if (!redirect) throw new CalendarError("invalid", "This copy of Calendar has no relay to sign in through.");
    const verifier = randomText(48);
    const state = randomText(16);
    const challenge = b64url(await sha256(verifier));
    const authorize = new URL(client.authorize ?? AUTHORIZE);
    for (const [k, v] of Object.entries({ client_id: client.id, response_type: "code", scope: CALENDAR_SCOPE, access_type: "offline", prompt: "consent", code_challenge: challenge, code_challenge_method: "S256" })) authorize.searchParams.set(k, v);
    await this.#write("pending", { verifier, state, at: Date.now(), redirect, authorizeHash: b64url(await sha256(authorize.href)) } satisfies Pending);
    return { relay: new URL(redirect).origin, authorize: authorize.href, claimState: state };
  }

  /**
   * The code the relay handed this page, with the state this file made and the relay's hash of the sign-in URL the tab
   * went to, which must be the one start() made: redeemed here with the PKCE secret.
   */
  async finish(input: unknown): Promise<{ account: string }> {
    const client = await this.#client();
    const pending = await this.#read<Pending>("pending");
    if (!client || !pending || (client.redirect && pending.redirect !== client.redirect) || Date.now() - pending.at > PENDING_MS) throw new CalendarError("expired", "That sign-in is over: start it again.");
    const given = (input && typeof input === "object" ? input : {}) as { code?: unknown; state?: unknown; authorize_hash?: unknown };
    const code = typeof given.code === "string" && given.code.length <= 2048 ? given.code : null;
    if (!code || given.state !== pending.state) throw new CalendarError("invalid", "That sign-in isn't this one: start it again.");
    this.store.delete("pending");
    if (!pending.authorizeHash || given.authorize_hash !== pending.authorizeHash) throw new CalendarError("invalid", "That sign-in went through another sign-in page than the one Calendar asked for: start it again.");
    const t = await this.#token({ grant_type: "authorization_code", code, redirect_uri: pending.redirect, code_verifier: pending.verifier }, client);
    if (!t.refresh_token) throw new CalendarError("no-refresh", "Google gave no refresh token: remove Calendar's access at myaccount.google.com/permissions and sign in again.");
    if (!String(t.scope ?? "").split(" ").includes(CALENDAR_SCOPE)) throw new CalendarError("scope", "Google didn't give access to your calendar: sign in again and leave the calendar box ticked.");
    // The primary calendar's id is the account's address: read with the token itself, no other scope.
    const primary = (await this.#api("/calendars/primary", String(t.access_token))) as { id?: unknown };
    const tokens: Tokens = { refresh: String(t.refresh_token), access: String(t.access_token), expires: Date.now() + Number(t.expires_in ?? 0) * 1000, account: typeof primary.id === "string" ? primary.id : "Google Calendar", client: client.id };
    await this.#write("tokens", tokens);
    return { account: tokens.account };
  }

  /** Revokes the sign-in at Google (best effort) and forgets it, the person's client too. */
  async disconnect() {
    const tokens = await this.#read<Tokens>("tokens");
    if (tokens) await this.fetcher(REVOKE, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: tokens.refresh }) }).catch(() => undefined);
    for (const name of ["tokens", "pending", "client"]) this.store.delete(name);
  }

  async #token(params: Record<string, string>, client: Client): Promise<Record<string, unknown>> {
    const res = await this.fetcher(TOKEN, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...params, client_id: client.id, client_secret: client.secret }) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      if (body.error === "invalid_grant") throw new CalendarError("invalid_grant", "Google ended this sign-in: sign in again.");
      if (body.error === "invalid_client") throw new CalendarError("invalid_client", "Google doesn't know that OAuth client (or its secret): check them.");
      throw new CalendarError("google", `Google's sign-in answered ${res.status}.`);
    }
    return body;
  }

  /** A fresh access token, refreshed when it's within a minute of expiring. A refresh Google refuses signs out. */
  async #access(): Promise<string> {
    const client = await this.#client();
    const tokens = await this.#tokens();
    if (!client || !tokens) throw new CalendarError("signed-out", "Sign in to Google first.");
    if (tokens.access && tokens.expires - 60_000 > Date.now()) return tokens.access;
    try {
      const t = await this.#token({ grant_type: "refresh_token", refresh_token: tokens.refresh }, client);
      const next = { ...tokens, access: String(t.access_token), expires: Date.now() + Number(t.expires_in ?? 0) * 1000 };
      await this.#write("tokens", next);
      return next.access;
    } catch (e) {
      if (e instanceof CalendarError && e.code === "invalid_grant") this.store.delete("tokens");
      throw e;
    }
  }

  async #api(path: string, access: string): Promise<Record<string, unknown>> {
    const res = await this.fetcher(`${API}${path}`, { headers: { authorization: `Bearer ${access}`, accept: "application/json" } });
    // A body cut off mid-read is no answer: an empty one would read as no events.
    const body = (await res.json().catch(() => undefined)) as Record<string, unknown> | undefined;
    if (res.status === 404) throw new CalendarError("not-found", "Google has no such calendar or event.");
    if (res.status === 401 || res.status === 403) throw new CalendarError("forbidden", "Google Calendar refused: sign in again.");
    if (!res.ok) throw new CalendarError("google", `Google Calendar answered ${res.status}.`);
    if (!body || typeof body !== "object") throw new CalendarError("google", "Google's answer didn't arrive whole. Try again.");
    return body;
  }

  get(path: string): Promise<Record<string, unknown>> {
    return this.#access().then((a) => this.#api(path, a));
  }
}

// ---- Reading events

/** One event, as the page shows it. */
export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  link?: string;
}

/** An RFC 3339 time, as Google takes timeMin and timeMax. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** An event id: what Google's look like, nothing that changes the path. */
const ID = /^[A-Za-z0-9@._+-]{1,1024}$/;
export const MAX_EVENTS = 250;

function toEvent(e: Record<string, any>): CalendarEvent {
  const allDay = !!e.start?.date && !e.start?.dateTime;
  return {
    id: String(e.id),
    summary: typeof e.summary === "string" ? e.summary : "(No title)",
    start: String(e.start?.dateTime ?? e.start?.date ?? ""),
    end: String(e.end?.dateTime ?? e.end?.date ?? ""),
    allDay,
    ...(typeof e.location === "string" && { location: e.location }),
    ...(typeof e.description === "string" && { description: e.description.slice(0, 4000) }),
    ...(typeof e.htmlLink === "string" && e.htmlLink.startsWith("https://") && { link: e.htmlLink }),
  };
}

/** The primary calendar's events between `from` and `to`, in order, recurring ones one by one; `more`: Google has more. */
export async function listEvents(google: GoogleAccount, from: unknown, to: unknown): Promise<{ events: CalendarEvent[]; more: boolean }> {
  const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: String(MAX_EVENTS) });
  for (const [k, v] of [["timeMin", from], ["timeMax", to]] as const) {
    if (v === undefined) continue;
    if (typeof v !== "string" || v.length > 64 || !TIME.test(v)) throw new CalendarError("invalid", `${k} is a time like 2026-12-13T00:00:00Z.`);
    q.set(k, v);
  }
  const page = await google.get(`/calendars/primary/events?${q}`);
  const items = Array.isArray(page.items) ? (page.items as Record<string, any>[]) : [];
  return { events: items.filter((e) => e && e.status !== "cancelled").map(toEvent), more: typeof page.nextPageToken === "string" && !!page.nextPageToken };
}

/** One event of the primary calendar; a cancelled one is not-found, as listEvents leaves it out. */
export async function getEvent(google: GoogleAccount, id: unknown): Promise<CalendarEvent> {
  if (typeof id !== "string" || !ID.test(id)) throw new CalendarError("invalid", "Name an event.");
  const event = await google.get(`/calendars/primary/events/${encodeURIComponent(id)}`);
  if (event.status === "cancelled") throw new CalendarError("not-found", "That event was cancelled.");
  if (typeof event.id !== "string") throw new CalendarError("google", "Google's answer had no event in it.");
  return toEvent(event);
}
