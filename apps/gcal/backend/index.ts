// Google Calendar Connector's LiveWorker (appos.actors.Connector): the person's home file, holding their Google sign-in
// (read-only Calendar), and the service app that answers the apps its manifest lists (appos.service.callers).
//
//   The page's calls (RPC, the owner's only): status(), connect(code, verifier, redirectUri) after the sign-in popup
//   (workers/dashboard/connector-pages.ts) handed the page a code through appOS's auth proxy, disconnect().
//   The host's calls (POST /appos/service/<action>): only with env.appos.caller().serving.role "service", which the
//   host sets on its own call and no client can, naming the app whose server called; the host already checked it
//   against the list this build signs. Actions: listEvents, getEvent.
//
// The OAuth client is appOS's, set with `appos secrets` (never in the bundle): GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET. GOOGLE_AUTHORIZE_URL, GOOGLE_TOKEN_URL, GOOGLE_API_URL and GOOGLE_SIGNIN_PAGE swap the
// provider, for a dummy one (examples/calendar). The tokens live in this file's SQLite and leave it only as the
// Authorization of a call to Google: no action, page call or log returns one.
import { DurableObject } from "cloudflare:workers";

const SERVICE_PATH = "/appos/service/";
const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const DEFAULTS = {
  GOOGLE_AUTHORIZE_URL: "https://accounts.google.com/o/oauth2/v2/auth",
  GOOGLE_TOKEN_URL: "https://oauth2.googleapis.com/token",
  GOOGLE_API_URL: "https://www.googleapis.com/calendar/v3",
  /** The developer's sign-in page: appOS's own, the domain this app's DID names. */
  GOOGLE_SIGNIN_PAGE: "https://appos.assistant-ui.workers.dev/apps/gcal/signin",
};
type Config = { clientId: string; clientSecret: string } & typeof DEFAULTS;

/** What the page shows. */
export interface Status {
  /** appOS's Google client is set (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET). */
  configured: boolean;
  /** The sign-in: which Google account, since when. */
  account?: { email: string; since: number };
  /** For the page's Connect button: the developer's sign-in page, the client id, and the provider's sign-in page. */
  signin?: { page: string; clientId: string; authorize: string };
  /** The apps that called, the last 30 days. */
  usage: { day: string; app: string; calls: number }[];
}

/** One event, as the actions answer it. */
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

type Account = { email: string; refresh?: string; access?: string; expires: number; since: number };
type Caller = { user?: string; role?: string; serving?: { role: string; app: string } };
type Appos = { caller(): Caller | undefined };

class ActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const str = (v: unknown, max = 1024) => (typeof v === "string" && v.length <= max ? v : undefined);
/** An RFC 3339 time, as Google takes timeMin and timeMax. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** A calendar or event id: what Google's look like, nothing that changes the path. */
const ID = /^[A-Za-z0-9@._+-]{1,1024}$/;

/** Where the sign-in may come back to: the developer's own callback, or one on this machine for a dummy provider. */
function goodRedirect(raw: unknown, signinPage: string): string | undefined {
  try {
    const u = new URL(String(raw));
    const page = new URL(signinPage);
    if (u.search || u.hash || u.pathname !== "/apps/gcal/callback") return undefined;
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    return u.origin === page.origin || local ? u.href : undefined;
  } catch {
    return undefined;
  }
}

function toEvent(e: Record<string, any>): CalendarEvent {
  const allDay = !!e.start?.date && !e.start?.dateTime;
  return {
    id: String(e.id),
    summary: typeof e.summary === "string" ? e.summary : "(No title)",
    start: String(e.start?.dateTime ?? e.start?.date ?? ""),
    end: String(e.end?.dateTime ?? e.end?.date ?? ""),
    allDay,
    ...(typeof e.location === "string" ? { location: e.location } : {}),
    ...(typeof e.description === "string" ? { description: e.description.slice(0, 4000) } : {}),
    ...(typeof e.htmlLink === "string" && e.htmlLink.startsWith("https://") ? { link: e.htmlLink } : {}),
  };
}

export class Connector extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS google (id INTEGER PRIMARY KEY CHECK (id = 1), email TEXT NOT NULL, refresh TEXT, access TEXT, expires INTEGER NOT NULL, since INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS usage (day TEXT NOT NULL, app TEXT NOT NULL, calls INTEGER NOT NULL, PRIMARY KEY (day, app))`);
    return sql;
  })();

  #caller(): Caller | undefined {
    return (this.env as { appos?: Appos }).appos?.caller();
  }

  #owner() {
    if (this.#caller()?.role !== "owner") throw new Error("Only this file's owner manages its Google sign-in.");
  }

  #config(): Config | undefined {
    const env = this.env as Record<string, unknown>;
    const clientId = str(env.GOOGLE_CLIENT_ID);
    const clientSecret = str(env.GOOGLE_CLIENT_SECRET);
    if (!clientId || !clientSecret) return undefined;
    const pick = (k: keyof typeof DEFAULTS) => str(env[k]) || DEFAULTS[k];
    return {
      clientId,
      clientSecret,
      GOOGLE_AUTHORIZE_URL: pick("GOOGLE_AUTHORIZE_URL"),
      GOOGLE_TOKEN_URL: pick("GOOGLE_TOKEN_URL"),
      GOOGLE_API_URL: pick("GOOGLE_API_URL").replace(/\/+$/, ""),
      GOOGLE_SIGNIN_PAGE: pick("GOOGLE_SIGNIN_PAGE"),
    };
  }

  #account(): Account | undefined {
    const r = this.#sql.exec(`SELECT email, refresh, access, expires, since FROM google WHERE id = 1`).toArray()[0];
    return r && { email: r.email as string, refresh: (r.refresh as string | null) ?? undefined, access: (r.access as string | null) ?? undefined, expires: r.expires as number, since: r.since as number };
  }

  // --- The page (RPC)

  status(): Status {
    this.#owner();
    const config = this.#config();
    const account = this.#account();
    this.#sql.exec(`DELETE FROM usage WHERE day < ?`, utcDay(Date.now() - 30 * 86_400_000));
    const usage = this.#sql
      .exec(`SELECT day, app, calls FROM usage ORDER BY day DESC, calls DESC`)
      .toArray()
      .map((r) => ({ day: r.day as string, app: r.app as string, calls: r.calls as number }));
    return {
      configured: !!config,
      ...(account ? { account: { email: account.email, since: account.since } } : {}),
      ...(config ? { signin: { page: config.GOOGLE_SIGNIN_PAGE, clientId: config.clientId, authorize: config.GOOGLE_AUTHORIZE_URL } } : {}),
      usage,
    };
  }

  /** Redeems the code the sign-in popup handed the page, with the page's PKCE secret and the client secret. */
  async connect(code: unknown, verifier: unknown, redirectUri: unknown): Promise<Status> {
    this.#owner();
    const config = this.#config();
    if (!config) throw new Error("appOS's Google client isn't set up yet.");
    const redirect = goodRedirect(redirectUri, config.GOOGLE_SIGNIN_PAGE);
    if (typeof code !== "string" || !code || code.length > 2048 || typeof verifier !== "string" || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier) || !redirect) {
      throw new Error("That sign-in didn't come back whole. Try again.");
    }
    const token = await this.#token(config, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect });
    if (typeof token.access_token !== "string") throw new Error(`Google didn't sign you in (${String(token.error ?? "no token")}). Try again.`);
    // Google's consent lets a person leave a scope out: without the calendar there's nothing to serve.
    if (typeof token.scope === "string" && !token.scope.split(" ").includes(SCOPE)) throw new Error("Google didn't give access to your calendar. Connect again, and leave the calendar box ticked.");
    const expires = Date.now() + Math.max(60, Number(token.expires_in) || 3600) * 1000;
    // The account's primary calendar's id is its email: read with the token itself, no other scope.
    const primary = await this.#get(config, token.access_token, "/calendars/primary");
    const email = typeof primary.id === "string" ? primary.id : "your Google account";
    const before = this.#account();
    const refresh = typeof token.refresh_token === "string" ? token.refresh_token : before?.email === email ? before.refresh : undefined;
    this.#sql.exec(
      `INSERT OR REPLACE INTO google (id, email, refresh, access, expires, since) VALUES (1, ?, ?, ?, ?, ?)`,
      email,
      refresh ?? null,
      token.access_token,
      expires,
      Date.now(),
    );
    return this.status();
  }

  /** Forgets the sign-in here, and asks Google to revoke it. */
  async disconnect(): Promise<Status> {
    this.#owner();
    const account = this.#account();
    this.#sql.exec(`DELETE FROM google`);
    const config = this.#config();
    const token = account?.refresh ?? account?.access;
    // Google's revoke endpoint; a dummy provider has none, and a failure leaves only Google's side, which expires.
    if (token && config?.GOOGLE_TOKEN_URL === DEFAULTS.GOOGLE_TOKEN_URL) {
      await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }) }).catch(() => {});
    }
    return this.status();
  }

  // --- The host's calls: the actions other apps' servers call

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(SERVICE_PATH)) return new Response("Not found", { status: 404 });
    const caller = this.#caller();
    // Only the host's own call for a service carries serving, and only to its owner's home file.
    if (caller?.serving?.role !== "service" || caller.role !== "owner") return Response.json({ error: "forbidden", message: "Only appOS sends service calls here." }, { status: 403 });
    const action = path.slice(SERVICE_PATH.length);
    const app = caller.serving.app;
    let args: Record<string, unknown> = {};
    try {
      const text = await request.text();
      const parsed = text ? JSON.parse(text) : {};
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) args = parsed;
    } catch {
      return Response.json({ error: "bad-request", message: "Send the action's arguments as a JSON object." }, { status: 400 });
    }
    try {
      let result: unknown;
      if (action === "listEvents") result = await this.#listEvents(args);
      else if (action === "getEvent") result = await this.#getEvent(args);
      else throw new ActionError("bad-action", "Google Calendar Connector answers listEvents and getEvent.", 404);
      this.#sql.exec(`INSERT INTO usage (day, app, calls) VALUES (?, ?, 1) ON CONFLICT (day, app) DO UPDATE SET calls = calls + 1`, utcDay(), app.slice(0, 2048));
      return Response.json(result, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      const err = e instanceof ActionError ? e : new ActionError("google-error", e instanceof Error ? e.message : String(e), 502);
      return Response.json({ error: err.code, message: err.message }, { status: err.status, headers: { "cache-control": "no-store" } });
    }
  }

  /**
   * listEvents { calendarId?, timeMin?, timeMax?, maxResults? }: the events in that time, in order, recurring ones one by
   * one; `more`: Google has more after them (its next page), which a count can't tell.
   */
  async #listEvents(args: Record<string, unknown>): Promise<{ events: CalendarEvent[]; more: boolean }> {
    const calendar = args.calendarId === undefined ? "primary" : str(args.calendarId);
    if (!calendar || !ID.test(calendar)) throw new ActionError("bad-request", "calendarId is a calendar's id, or leave it out for the primary one.");
    const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime" });
    for (const k of ["timeMin", "timeMax"] as const) {
      if (args[k] === undefined) continue;
      const t = str(args[k], 64);
      if (!t || !TIME.test(t)) throw new ActionError("bad-request", `${k} is a time like 2026-12-13T00:00:00Z.`);
      q.set(k, t);
    }
    const max = args.maxResults === undefined ? 50 : Number(args.maxResults);
    if (!Number.isInteger(max) || max < 1 || max > 250) throw new ActionError("bad-request", "maxResults is 1 to 250.");
    q.set("maxResults", String(max));
    const page = await this.#call(`/calendars/${encodeURIComponent(calendar)}/events?${q}`);
    const items = Array.isArray(page.items) ? (page.items as Record<string, any>[]) : [];
    return { events: items.filter((e) => e && e.status !== "cancelled").map(toEvent), more: typeof page.nextPageToken === "string" && !!page.nextPageToken };
  }

  /** getEvent { calendarId?, eventId }: one event; a cancelled one is not-found, as listEvents leaves it out. */
  async #getEvent(args: Record<string, unknown>): Promise<{ event: CalendarEvent }> {
    const calendar = args.calendarId === undefined ? "primary" : str(args.calendarId);
    const id = str(args.eventId);
    if (!calendar || !ID.test(calendar) || !id || !ID.test(id)) throw new ActionError("bad-request", "Name the event by its eventId (and calendarId, or the primary calendar).");
    const event = await this.#call(`/calendars/${encodeURIComponent(calendar)}/events/${encodeURIComponent(id)}`);
    if (event.status === "cancelled") throw new ActionError("not-found", "That event was cancelled.", 404);
    if (typeof event.id !== "string") throw new ActionError("google-error", "Google's answer had no event in it.", 502);
    return { event: toEvent(event) };
  }

  // --- Google

  /** A GET of Google Calendar's API as the person, with a fresh access token. */
  async #call(path: string): Promise<Record<string, any>> {
    const config = this.#config();
    if (!config) throw new ActionError("not-configured", "Google Calendar Connector isn't set up yet: appOS's Google client is missing.", 503);
    const account = this.#account();
    if (!account) throw new ActionError("not-connected", "Connect Google in Google Calendar Connector first.", 409);
    let access = account.access;
    if (!access || account.expires < Date.now() + 60_000) access = await this.#refresh(config, account);
    return this.#get(config, access, path);
  }

  async #get(config: Config, access: string, path: string): Promise<Record<string, any>> {
    const res = await fetch(`${config.GOOGLE_API_URL}${path}`, { headers: { authorization: `Bearer ${access}`, accept: "application/json" } });
    // A body cut off mid-read is no answer: an empty one would read as no events.
    const body = (await res.json().catch(() => undefined)) as Record<string, any> | undefined;
    if (res.ok && (!body || typeof body !== "object")) throw new ActionError("google-error", "Google's answer didn't arrive whole. Try again.", 502);
    if (res.status === 401) throw new ActionError("not-connected", "Google no longer accepts this sign-in. Connect Google again.", 409);
    if (res.status === 404) throw new ActionError("not-found", "Google has no such calendar or event.", 404);
    if (!res.ok) throw new ActionError("google-error", `Google answered ${res.status}: ${String(body?.error?.message ?? "no reason given").slice(0, 300)}`, 502);
    return body!;
  }

  async #refresh(config: Config, account: Account): Promise<string> {
    if (!account.refresh) {
      this.#sql.exec(`DELETE FROM google`);
      throw new ActionError("not-connected", "The Google sign-in ended. Connect Google again.", 409);
    }
    const token = await this.#token(config, { grant_type: "refresh_token", refresh_token: account.refresh });
    if (typeof token.access_token !== "string") {
      // Revoked, expired (a client in testing mode keeps a sign-in 7 days) or the password changed: sign in again.
      if (token.error === "invalid_grant") this.#sql.exec(`DELETE FROM google`);
      throw new ActionError("not-connected", "Google ended this sign-in. Connect Google again.", 409);
    }
    const expires = Date.now() + Math.max(60, Number(token.expires_in) || 3600) * 1000;
    this.#sql.exec(`UPDATE google SET access = ?, expires = ?, refresh = COALESCE(?, refresh) WHERE id = 1`, token.access_token, expires, typeof token.refresh_token === "string" ? token.refresh_token : null);
    return token.access_token;
  }

  async #token(config: Config, params: Record<string, string>): Promise<Record<string, any>> {
    const res = await fetch(config.GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ ...params, client_id: config.clientId, client_secret: config.clientSecret }),
    });
    return ((await res.json().catch(() => ({}))) as Record<string, any>) ?? {};
  }
}
