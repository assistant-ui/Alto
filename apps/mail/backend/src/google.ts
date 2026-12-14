// Gmail through a Google OAuth client, read-only (gmail.readonly). The client is the app's publisher's when it set one
// (its server secrets GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, `appos secrets`), the same code on every host; else
// the person's own ("bring your own"): they make a Web application OAuth client in their own Google Cloud project
// (Gmail API on, themselves a test user, Mail's relay's /callback as its redirect URI) and give Mail its id and secret.
// Either way the sign-in, and the tokens, are this file's own.
//
// Sign-in: always Mail's DBCR relay (appOS workers/relay), authorization code with PKCE S256 and the client secret,
// scope gmail.readonly only, redeemed here, server side. start() makes the PKCE secret and a claim state, kept here for
// 10 minutes, and gives the page Google's sign-in URL; the page takes the tab to the relay (appos.relay.start), and
// back in Mail claims the code from the relay's frame (appos.relay.claim), which hands it to Mail's origin only, with
// this claim state and a hash of the sign-in URL it went to; finish({ code, state, authorize_hash }) redeems it only
// when that URL is the one made here, so a shell can't swap in another sign-in page and hand Mail someone else's code. The relay is Mail's own (appos.relay.url(), from its DID, which
// the page passes to start), or the one the publisher's client registered: its GOOGLE_REDIRECT_URI,
// https://<relay>/callback. GOOGLE_AUTHORIZE_URL swaps Google's sign-in page, for a test against a fake Google.
//
// Kept in this file, each sealed in the vault (vault.ts), never returned to the page or logged: the person's client
// secret, the refresh and access tokens, the sign-in in progress. The publisher's client is never kept: it stays in
// the app's secrets. Disconnect revokes the refresh token at Google and deletes it all.
import { COMMON_FOLDERS, MailError, type MailAccount, type MailFolder, type MailList, type MailMessage, type MailSource, type MailSummary } from "./types";
import type { Vault } from "./vault";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const REVOKE = "https://oauth2.googleapis.com/revoke";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const PENDING_MS = 10 * 60_000;
const CLIENT_ID = /^[0-9]{6,30}-[a-z0-9]{10,64}\.apps\.googleusercontent\.com$/;

/** Where this source keeps its sealed values (the file's SQLite). */
export interface SealedStore {
  get(name: string): string | undefined;
  set(name: string, value: string): void;
  delete(name: string): void;
}

export interface GoogleStatus {
  /** The OAuth client: the publisher's (`publisher`), or the one the person gave. */
  client?: { id: string; publisher?: true };
  /** The publisher's client's redirect URI, a relay's /callback; without one, Mail's own relay's (appos.relay.url()). */
  redirectUri?: string;
  /** The relay the publisher's client signs in through: the redirect's origin. */
  relay?: string;
  /** Signed in: which account. */
  account?: string;
  /** No vault on this host (MAIL_VAULT_KEY unset): nothing secret can be kept here. */
  noVault?: true;
}

type Client = { id: string; secret: string };
/** The publisher's client, from the app's server secrets, with the relay callback it registered, if not Mail's own. */
export type PublisherClient = Client & { redirect?: string; authorize?: string };
/** `client`: the client the tokens are for (a sign-in from before has none: the person's own). */
type Tokens = { refresh: string; access?: string; expires: number; account: string; client?: string };
/** `authorizeHash`: base64url SHA-256 of the sign-in URL handed to the relay, which hands it back with the code. */
type Pending = { verifier: string; state: string; at: number; redirect?: string; authorizeHash?: string };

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

  /** The client a sign-in uses: the publisher's, else the person's own (through Mail's own relay). */
  async #client(): Promise<(Client & { redirect?: string; authorize?: string; publisher?: true }) | undefined> {
    if (this.publisher) return { ...this.publisher, publisher: true };
    return this.#read<Client>("client");
  }

  /** The sign-in, when it is the current client's (one made with another client is over). */
  async #tokens(): Promise<Tokens | undefined> {
    const tokens = await this.#read<Tokens>("tokens");
    const client = await this.#client();
    if (!tokens || !client) return undefined;
    return (tokens.client ?? (await this.#read<Client>("client"))?.id) === client.id ? tokens : undefined;
  }

  async #read<T>(name: string): Promise<T | undefined> {
    const sealed = this.store.get(name);
    if (!sealed || !this.vault) return undefined;
    const text = await this.vault.open(`google:${name}`, sealed);
    return text === undefined ? undefined : (JSON.parse(text) as T);
  }

  async #write(name: string, value: unknown) {
    if (!this.vault) throw new MailError("no-vault", "This host keeps no secrets for Mail (its MAIL_VAULT_KEY isn't set), so it can't keep a Google sign-in.");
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

  async connected(): Promise<boolean> {
    return !!(await this.#tokens());
  }

  /** The person's OAuth client. A new one signs the old sign-in out. Not while the publisher gives one. */
  async setClient(id: unknown, secret: unknown) {
    if (this.publisher) throw new MailError("invalid", "This copy of Mail signs in with its publisher's Google client.");
    const cid = typeof id === "string" ? id.trim() : "";
    const sec = typeof secret === "string" ? secret.trim() : "";
    if (!CLIENT_ID.test(cid)) throw new MailError("invalid", "The client ID looks like 1234567890-abc….apps.googleusercontent.com.");
    if (sec.length < 10 || sec.length > 200 || /\s/.test(sec)) throw new MailError("invalid", "Paste the client secret as Google shows it.");
    await this.disconnect();
    await this.#write("client", { id: cid, secret: sec } satisfies Client);
  }

  /**
   * A new sign-in through a relay: its PKCE secret and claim state kept here for 10 minutes, and Google's sign-in URL
   * the page hands the relay (appos.relay.start), which sets its redirect_uri and state. The relay is the publisher's
   * client's, else `ownRelay`, Mail's own (the page's appos.relay.url()). The verifier never leaves this file.
   */
  async start(ownRelay?: unknown): Promise<{ relay: string; authorize: string; claimState: string }> {
    const client = await this.#client();
    if (!client) throw new MailError("no-client", "Add your Google OAuth client first.");
    const redirect = client.redirect ?? (typeof ownRelay === "string" ? relayCallback(`${ownRelay.replace(/\/+$/, "")}/callback`) : undefined);
    if (!redirect) throw new MailError("invalid", "This copy of Mail has no relay to sign in through.");
    const verifier = randomText(48);
    const state = randomText(16);
    const challenge = b64url(await sha256(verifier));
    const authorize = new URL(client.authorize ?? AUTHORIZE);
    for (const [k, v] of Object.entries({ client_id: client.id, response_type: "code", scope: GMAIL_SCOPE, access_type: "offline", prompt: "consent", code_challenge: challenge, code_challenge_method: "S256" })) authorize.searchParams.set(k, v);
    await this.#write("pending", { verifier, state, at: Date.now(), redirect, authorizeHash: b64url(await sha256(authorize.href)) } satisfies Pending);
    return { relay: new URL(redirect).origin, authorize: authorize.href, claimState: state };
  }

  /** The sign-in in progress, for the current client (the publisher's on the relay it registered), within 10 minutes. */
  async #pending(): Promise<{ client: Client; pending: Pending; redirect: string }> {
    const client = await this.#client();
    const pending = await this.#read<Pending>("pending");
    const redirect = pending?.redirect ?? "";
    if (!client || !pending || !redirect || (client.redirect && redirect !== client.redirect) || Date.now() - pending.at > PENDING_MS) throw new MailError("expired", "That sign-in is over: start it again.");
    return { client, pending, redirect };
  }

  /**
   * The code the relay handed this page, with the state this file made and the relay's hash of the sign-in URL the tab
   * went to, which must be the one start() made: redeemed here with the PKCE secret.
   */
  async finish(input: unknown): Promise<{ account: string }> {
    const { client, pending, redirect } = await this.#pending();
    const given = (input && typeof input === "object" ? input : {}) as { code?: unknown; state?: unknown; authorize_hash?: unknown };
    const code = typeof given.code === "string" && given.code.length <= 2048 ? given.code : null;
    if (!code || given.state !== pending.state) throw new MailError("invalid", "That sign-in isn't this one: start it again.");
    if (!pending.authorizeHash || given.authorize_hash !== pending.authorizeHash) {
      this.store.delete("pending");
      throw new MailError("invalid", "That sign-in went through another sign-in page than the one Mail asked for: start it again.");
    }
    this.store.delete("pending");
    const t = await this.#token({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: pending.verifier }, client);
    if (!t.refresh_token) throw new MailError("no-refresh", "Google gave no refresh token: remove Mail's access at myaccount.google.com/permissions and sign in again.");
    const granted = String(t.scope ?? "").split(" ");
    if (!granted.includes(GMAIL_SCOPE)) throw new MailError("scope", "Google didn't grant reading Gmail: tick it on Google's consent screen.");
    const profile = (await this.#api("/profile", String(t.access_token))) as { emailAddress?: string };
    const tokens: Tokens = { refresh: String(t.refresh_token), access: String(t.access_token), expires: Date.now() + Number(t.expires_in ?? 0) * 1000, account: profile.emailAddress ?? "Gmail", client: client.id };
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
      if (body.error === "invalid_grant") throw new MailError("invalid_grant", "Google ended this sign-in: connect again.");
      if (body.error === "invalid_client") throw new MailError("invalid_client", "Google doesn't know that OAuth client (or its secret): check them.");
      throw new MailError("google", `Google's sign-in answered ${res.status}.`);
    }
    return body;
  }

  /** A fresh access token, refreshed when it's within a minute of expiring. A refresh Google refuses signs out. */
  async access(): Promise<string> {
    const client = await this.#client();
    const tokens = await this.#tokens();
    if (!client || !tokens) throw new MailError("signed-out", "Connect your Gmail first.");
    if (tokens.access && tokens.expires - 60_000 > Date.now()) return tokens.access;
    try {
      const t = await this.#token({ grant_type: "refresh_token", refresh_token: tokens.refresh }, client);
      const next = { ...tokens, access: String(t.access_token), expires: Date.now() + Number(t.expires_in ?? 0) * 1000 };
      await this.#write("tokens", next);
      return next.access;
    } catch (e) {
      if (e instanceof MailError && e.code === "invalid_grant") this.store.delete("tokens");
      throw e;
    }
  }

  async #api(path: string, access: string): Promise<unknown> {
    const res = await this.fetcher(`${API}${path}`, { headers: { authorization: `Bearer ${access}` } });
    if (res.status === 404) throw new MailError("not-found", "Gmail has no such message.");
    if (res.status === 401 || res.status === 403) throw new MailError("forbidden", "Gmail refused: connect again.");
    if (!res.ok) throw new MailError("google", `Gmail answered ${res.status}.`);
    return res.json();
  }

  get(path: string): Promise<unknown> {
    return this.access().then((a) => this.#api(path, a));
  }
}

// ---- Reading Gmail's messages

type Part = { partId?: string; mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { size?: number; data?: string; attachmentId?: string }; parts?: Part[] };
type GmailMessage = { id: string; threadId?: string; labelIds?: string[]; snippet?: string; internalDate?: string; payload?: Part };

const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

/** Gmail's base64url body, decoded in the part's charset (UTF-8 when it names none Workers know). */
function decodeBody(data: string, contentType: string | undefined): string {
  const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const charset = /charset="?([^";\s]+)/i.exec(contentType ?? "")?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** The message's text and HTML bodies (the first of each that isn't a file), and its files. */
export function bodiesOf(root: Part | undefined) {
  let text: string | undefined;
  let html: string | undefined;
  const attachments: MailMessage["attachments"] = [];
  const walk = (p: Part) => {
    const type = (p.mimeType ?? "").toLowerCase();
    if (p.filename) {
      attachments.push({ filename: p.filename, ...(p.mimeType && { mimeType: p.mimeType }), ...(typeof p.body?.size === "number" && { size: p.body.size }) });
      return;
    }
    if (p.body?.data && type === "text/plain" && text === undefined) text = decodeBody(p.body.data, header(p, "Content-Type"));
    else if (p.body?.data && type === "text/html" && html === undefined) html = decodeBody(p.body.data, header(p, "Content-Type"));
    for (const c of p.parts ?? []) walk(c);
  };
  if (root) walk(root);
  return { text, html, attachments };
}

function summaryOf(m: GmailMessage, account: string): MailSummary {
  const p = m.payload;
  const date = m.internalDate ? new Date(Number(m.internalDate)).toISOString() : header(p, "Date");
  return {
    id: `gmail:${m.id}`,
    ...(m.threadId && { threadId: m.threadId }),
    ...(date && { date }),
    from: header(p, "From") ?? "",
    ...(header(p, "To") && { to: header(p, "To") }),
    subject: header(p, "Subject") ?? "",
    ...(m.snippet && { snippet: decodeEntities(m.snippet) }),
    labels: m.labelIds ?? [],
    ...(m.labelIds?.includes("UNREAD") && { unread: true }),
    account,
  };
}

/** Gmail's snippets come HTML-escaped. */
const decodeEntities = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] ?? _);

const GMAIL_ID = /^[A-Za-z0-9]{6,64}$/;
const META = ["From", "To", "Subject", "Date"].map((h) => `metadataHeaders=${h}`).join("&");

export class GoogleSource implements MailSource {
  readonly kind = "google";
  constructor(private readonly google: GoogleAccount) {}

  async #account() {
    return (await this.google.status()).account ?? "Gmail";
  }

  async accounts(): Promise<MailAccount[]> {
    return [{ account: await this.#account(), kind: "google" }];
  }

  async folders(): Promise<MailFolder[]> {
    const r = (await this.google.get("/labels")) as { labels?: { id: string; name: string; type?: string }[] };
    const own = (r.labels ?? []).filter((l) => l.type === "user").sort((a, b) => a.name.localeCompare(b.name));
    return [...COMMON_FOLDERS, ...own.map((l) => ({ id: `label:${l.id}`, name: l.name, query: `label:${l.name.replace(/[\s"]+/g, "-")}` }))];
  }

  async list(query: string, limit: number): Promise<MailList> {
    const account = await this.#account();
    const q = new URLSearchParams({ maxResults: String(limit), ...(query && { q: query }) });
    const r = (await this.google.get(`/messages?${q}`)) as { messages?: { id: string }[]; nextPageToken?: string };
    const messages = await Promise.all((r.messages ?? []).map((m) => this.google.get(`/messages/${m.id}?format=metadata&${META}`) as Promise<GmailMessage>));
    return { messages: messages.map((m) => summaryOf(m, account)), ...(r.nextPageToken && { more: true }) };
  }

  async message(id: string): Promise<MailMessage> {
    const own = id.startsWith("gmail:") ? id.slice(6) : "";
    if (!GMAIL_ID.test(own)) throw new MailError("invalid", "That isn't a Gmail message id.");
    const account = await this.#account();
    const m = (await this.google.get(`/messages/${own}?format=full`)) as GmailMessage;
    const { text, html, attachments } = bodiesOf(m.payload);
    let thread: MailSummary[] = [];
    if (m.threadId && GMAIL_ID.test(m.threadId)) {
      const t = (await this.google.get(`/threads/${m.threadId}?format=metadata&${META}`).catch(() => ({}))) as { messages?: GmailMessage[] };
      thread = (t.messages ?? []).map((x) => summaryOf(x, account));
    }
    const cc = header(m.payload, "Cc");
    const replyTo = header(m.payload, "Reply-To");
    return {
      ...summaryOf(m, account),
      ...(cc && { cc }),
      ...(replyTo && { replyTo }),
      text: text ?? "",
      ...(html && { html }),
      attachments,
      thread,
      url: `https://mail.google.com/mail/u/${encodeURIComponent(account)}/#all/${own}`,
    };
  }
}
