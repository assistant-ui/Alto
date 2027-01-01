// Alto's Discord gate: while it's on, anyone may sign up, and using Alto signed in takes being in Alto's Discord server.
// Signed out, Alto works on the device without it. One
// switch, the dashboard's ALTO_DISCORD_GATE (workers/dashboard/cloudflare.config.ts), turns it all on or off: the dashboard
// gates pages and the shell's API calls itself (workers/dashboard/worker/sign-in/discord-gate.ts), and sends DISCORD_GATE on the
// requests whose sign-in only the cloud sees (CLIs, agents' refreshes, Agentbase hosts), as it does members-only's.
//
// Each Alto account links one Discord account, by Discord's OAuth (scopes identify and guilds.join): the dashboard's
// Connect Discord (/api/auth/discord/start) and its callback, with this file doing the parts that need the secrets
// (DiscordEnv). Joining is one click: the callback adds the
// person to the server with their token (PUT /guilds/{guild}/members/{user}) when they aren't in it yet. A Discord account
// links one Alto account: linking it to another moves it there, and the first gates again. It lets in ACCOUNTS of them in
// ACCOUNTS_MS at most, so one Discord account is no way in for any number of Alto accounts, one after another.
//
// Discord takes 10 of those joins per 10 seconds for a server, so on a busy day some are refused (429). The account is
// linked all the same, as not in the server yet, and the person joins by the invite (DISCORD_INVITE), which has no such
// limit: the bot then finds them. Connecting works while the gate is off too, so people can connect ahead of it.
//
// Whether a linked person is still in the server is asked with the bot (GET /guilds/{guild}/members/{user}, 5 a second
// for the whole server), at most every CHECK_MS while they were in it (LEFT_CHECK_MS while they weren't, or when they
// press Check again), and kept in the Directory. The Directory asks, one question at a time for each person: whoever asks
// meanwhile gets its answer. When Discord can't answer (down, rate limited, no bot token), what was
// kept decides, and it is asked again RETRY_CHECK_MS later: someone in the server stays in (logged as
// discord-check-failed), so a Discord outage locks out nobody already in. Someone never linked is gated whatever Discord says,
// but for our own test accounts, which the dashboard's ALTO_TEST_MEMBERS names (listed).
//
// The flow's state is kept here, not in a cookie: an installed Safari app keeps cookies apart from Safari's, and Discord's
// page may open in either. The state names the Alto account that started it, and the callback takes it only from a
// browser signed in as that same account (the dashboard checks the session), so nobody can link their Discord to someone
// else's account, nor someone's Discord to theirs, with a link they send. PKCE (S256) binds the code to the flow too.
import type { Sql } from "../files/drive/tree";
import { addresses } from "../../dashboard/store";

/** On a request from the dashboard: the Discord gate is on (its value "1"). Only the dashboard's binding reaches the cloud. */
export const DISCORD_GATE = "x-alto-discord-gate";
/**
 * With DISCORD_GATE: the dashboard's ALTO_TEST_MEMBERS, the accounts that pass the gate with no Discord account (listed).
 * Only the dashboard's binding reaches the cloud.
 */
export const DISCORD_GATE_LISTED = "x-alto-discord-gate-listed";
/**
 * Whether an account passes the gate with no Discord account: its confirmed address is one `list` names (store.ts
 * addresses; no patterns, no domains). For our own test accounts, which have no Discord account. It
 * lets them in as a member is, and gives no other right. An empty or missing list names nobody.
 */
export function listed(who: { email: string | null | undefined; emailVerified: boolean }, list: string | null | undefined): boolean {
  const email = who.emailVerified ? (who.email?.trim().toLowerCase() ?? "") : "";
  return email !== "" && addresses(list).includes(email);
}
/** Alto's Discord server. */
export const DISCORD_GUILD = "1584485721329106996";
/** The server's own invite, which never runs out: for whoever Discord didn't let the bot add. */
export const DISCORD_INVITE = "https://discord.gg/PwNX3X4AeE";
const API = "https://discord.com/api/v10";
const AUTHORIZE = "https://discord.com/oauth2/authorize";
const SCOPES = "identify guilds.join";
/** How long a kept "in the server" stands before the bot is asked again: thousands of people fit in the bot's 5 a second. */
const CHECK_MS = 6 * 60 * 60_000;
/** After Discord didn't answer, how long until it is asked about that person again. */
const RETRY_CHECK_MS = 5 * 60_000;
/** Check again asks at most this often for one person. */
const PRESSED_CHECK_MS = 3000;
/** Until when the bot asks nothing: Discord's own word, on a 429. The limit is one for the whole server. */
let quietUntil = 0;
/** A join or sign-in Discord puts off (429) is tried once more when it says to wait no longer than this. */
const WAIT_MS = 2500;
/** The same for "not in the server": shorter, so someone who joined by the invite gets in soon. */
const LEFT_CHECK_MS = 60_000;
/** The Alto accounts one Discord account may let in within ACCOUNTS_MS, the one it is linked to now included. */
const ACCOUNTS = 3;
const ACCOUNTS_MS = 30 * 24 * 60 * 60_000;
/** A flow's life, Connect Discord to the callback. */
const FLOW_MS = 10 * 60_000;
const TIMEOUT_MS = 5000;
const SNOWFLAKE = /^\d{15,21}$/;
const STATE = /^[A-Za-z0-9_-]{43}$/;

export type DiscordAccess = "member" | "unlinked" | "left";

/** What a refused CLI, agent or host is told. */
export const DISCORD_REQUIRED = "Alto is a developer preview, and joining its Discord is the way in. Open https://alto-os.com, join there, then try again.";
/**
 * Alto's own Discord application, which people connect and whose bot adds them: its id (a var in cloudflare.config.ts), its OAuth
 * client secret and its bot's token (Worker secrets). The bot may do one thing in the server, Create Invite, which adding
 * someone takes. Never another application's: a token here with more rights would be the server's keys.
 */
export type DiscordEnv = { ALTO_DISCORD_CLIENT_ID?: string; ALTO_DISCORD_CLIENT_SECRET?: string; ALTO_DISCORD_BOT_TOKEN?: string };
type Log = (event: string, fields: Record<string, unknown>) => void;

/** The Directory's part of it (workers/cloud/identity/accounts/directory.ts): links, their last check, and flows under way. */
export class DiscordLinks {
  constructor(private readonly sql: Sql) {
    sql.exec(`CREATE TABLE IF NOT EXISTS discord_links (user TEXT PRIMARY KEY, discord TEXT NOT NULL UNIQUE, member INTEGER NOT NULL, checked INTEGER NOT NULL, linked INTEGER NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS discord_flows (state TEXT PRIMARY KEY, user TEXT NOT NULL, verifier TEXT NOT NULL, back TEXT NOT NULL, until INTEGER NOT NULL)`);
    // The accounts each Discord account was linked to, and when last, for ACCOUNTS: a link that moved on is in no other table.
    sql.exec(`CREATE TABLE IF NOT EXISTS discord_accounts (discord TEXT NOT NULL, user TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (discord, user))`);
  }

  linkOf(user: string): { discord: string; member: boolean; checked: number } | null {
    const r = this.sql.exec(`SELECT discord, member, checked FROM discord_links WHERE user = ?`, user).toArray()[0];
    return r ? { discord: r.discord as string, member: r.member === 1, checked: r.checked as number } : null;
  }

  /** Links `discord` to `user`, `member`: in the server as of now; it leaves whichever account had it. Answers whether it moved, or "used", and nothing is linked, when it let in ACCOUNTS others already. */
  link(user: string, discord: string, member: boolean, now: number): boolean | "used" {
    this.sweep(now);
    const others = this.sql.exec(`SELECT COUNT(*) AS n FROM discord_accounts WHERE discord = ? AND user != ?`, discord, user).toArray()[0]!.n as number;
    if (others >= ACCOUNTS) return "used";
    this.sql.exec(`INSERT INTO discord_accounts (discord, user, at) VALUES (?, ?, ?) ON CONFLICT (discord, user) DO UPDATE SET at = excluded.at`, discord, user, now);
    const moved = this.sql.exec(`DELETE FROM discord_links WHERE discord = ? AND user != ? RETURNING user`, discord, user).toArray().length > 0;
    this.sql.exec(
      `INSERT INTO discord_links (user, discord, member, checked, linked) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user) DO UPDATE SET discord = excluded.discord, member = excluded.member, checked = excluded.checked, linked = excluded.linked`,
      user, discord, member ? 1 : 0, now, now,
    );
    return moved;
  }

  /** What the bot said of a link, if the account still links that Discord account (it may have changed meanwhile). */
  noteCheck(user: string, discord: string, member: boolean, now: number): void {
    this.sql.exec(`UPDATE discord_links SET member = ?, checked = ? WHERE user = ? AND discord = ?`, member ? 1 : 0, now, user, discord);
  }

  /** A new flow for `user`, coming back to `back`: its state and PKCE verifier. A person has at most a few under way. */
  begin(user: string, back: string, now: number): { state: string; verifier: string } {
    this.sweep(now);
    this.sql.exec(`DELETE FROM discord_flows WHERE user = ? AND state NOT IN (SELECT state FROM discord_flows WHERE user = ? ORDER BY until DESC LIMIT 4)`, user, user);
    const state = randomB64(32);
    const verifier = randomB64(32);
    this.sql.exec(`INSERT INTO discord_flows (state, user, verifier, back, until) VALUES (?, ?, ?, ?, ?)`, state, user, verifier, back, now + FLOW_MS);
    return { state, verifier };
  }

  /**
   * Forgets what ran out: flows, and which accounts a Discord account let in, ACCOUNTS_MS after it last did. Sooner, and
   * it could let in more than ACCOUNTS; so that stays as long for an account that is deleted, too, and no longer.
   */
  sweep(now: number): void {
    this.sql.exec(`DELETE FROM discord_flows WHERE until <= ?`, now);
    this.sql.exec(`DELETE FROM discord_accounts WHERE at <= ?`, now - ACCOUNTS_MS);
  }

  /** Forgets an account that is deleted, all but what sweep takes. */
  forget(user: string): void {
    for (const t of ["discord_links", "discord_flows"]) this.sql.exec(`DELETE FROM ${t} WHERE user = ?`, user);
  }

  /** Takes a flow, once: its account, verifier and way back; null when there is none, or it's over. */
  take(state: string, now: number): { user: string; verifier: string; back: string } | null {
    const r = this.sql.exec(`DELETE FROM discord_flows WHERE state = ? RETURNING user, verifier, back, until`, state).toArray()[0];
    if (!r || (r.until as number) <= now) return null;
    return { user: r.user as string, verifier: r.verifier as string, back: r.back as string };
  }
}

/** What discordAccess reads and keeps: the Directory's, called from outside or by itself. */
interface CheckStore {
  discordLinkOf(user: string): Promise<{ discord: string; member: boolean; checked: number } | null> | { discord: string; member: boolean; checked: number } | null;
  /** `at`: when it counts as checked. */
  discordNoteCheck(user: string, discord: string, member: boolean, at: number): Promise<void> | void;
}

/** The Directory's methods this file calls (workers/cloud/identity/accounts/directory.ts). */
export interface DiscordStore extends CheckStore {
  discordLink(user: string, discord: string, member: boolean): Promise<boolean | "used">;
  discordBegin(user: string, back: string): Promise<{ state: string; verifier: string }>;
  discordTake(state: string): Promise<{ user: string; verifier: string; back: string } | null>;
}

function randomB64(n: number): string {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}
function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Whether `user` may use Alto now, by their link and the server (see the top of this file). `pressed`: they ask to be looked up now. */
export async function discordAccess(store: CheckStore, env: DiscordEnv, user: string, log: Log, pressed = false, fetchImpl: typeof fetch = fetch): Promise<DiscordAccess> {
  const link = await store.discordLinkOf(user);
  if (!link) return "unlinked";
  const kept: DiscordAccess = link.member ? "member" : "left";
  const every = link.member ? CHECK_MS : pressed ? PRESSED_CHECK_MS : LEFT_CHECK_MS;
  if (Date.now() - link.checked < every || Date.now() < quietUntil) return kept;
  const inServer = await guildMember(env, link.discord, log, fetchImpl);
  if (inServer === undefined) {
    log("discord-check-failed", { kept });
    if (link.member) await store.discordNoteCheck(user, link.discord, true, Date.now() - CHECK_MS + RETRY_CHECK_MS);
    return kept;
  }
  await store.discordNoteCheck(user, link.discord, inServer, Date.now());
  if (link.member && !inServer) log("discord-left", {});
  return inServer ? "member" : "left";
}

/** Whether a Discord account is in Alto's server, by the bot; undefined when Discord didn't say. */
async function guildMember(env: DiscordEnv, discord: string, log: Log, fetchImpl: typeof fetch): Promise<boolean | undefined> {
  if (!env.ALTO_DISCORD_BOT_TOKEN) return undefined;
  try {
    const res = await fetchImpl(`${API}/guilds/${DISCORD_GUILD}/members/${discord}`, {
      headers: { Authorization: `Bot ${env.ALTO_DISCORD_BOT_TOKEN}` },
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (res.ok) return true;
    // 10007 Unknown Member (and 10013 Unknown User): not in the server.
    if (res.status === 404) return false;
    if (res.status === 429) quietUntil = Date.now() + (Number(res.headers.get("retry-after")) || 1) * 1000;
    log("discord-member-status", { status: res.status });
    return undefined;
  } catch (e) {
    log("discord-member-status", { error: e instanceof Error ? e.name : "unknown" });
    return undefined;
  }
}

/** A call of the joining flow; put off by Discord (429) for no longer than WAIT_MS, it is sent once more. */
async function patiently(fetchImpl: typeof fetch, url: string, init: () => RequestInit): Promise<Response> {
  // Never on to where a redirect points: these calls carry a secret or a token, and such an answer is none (not ok).
  const send = () => fetchImpl(url, { ...init(), redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const res = await send();
  const wait = Number(res.headers.get("retry-after") ?? NaN) * 1000;
  if (res.status !== 429 || !(wait <= WAIT_MS)) return res;
  await res.body?.cancel();
  await new Promise((done) => setTimeout(done, wait));
  return send();
}

/** Where Connect Discord sends the person: Discord's consent page, with a new flow's state and PKCE challenge. `ask`: shown even to someone who approved before, to pick another Discord account. Null while this Alto has no Discord application. */
export async function discordBegin(store: DiscordStore, env: DiscordEnv, user: string, back: string, redirect: string, ask = false): Promise<string | null> {
  if (!env.ALTO_DISCORD_CLIENT_ID) return null;
  const { state, verifier } = await store.discordBegin(user, back);
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: env.ALTO_DISCORD_CLIENT_ID,
    scope: SCOPES,
    redirect_uri: redirect,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    // Someone who connected before isn't asked to approve again.
    prompt: ask ? "consent" : "none",
  });
  return `${AUTHORIZE}?${q}`;
}

/**
 * Why a callback didn't let the person in: they declined at Discord (declined: no code came), the flow was over or
 * unknown, it was another account's, Discord refused a step (discord) or is busy or down (busy). Linked, but not in the
 * server: Discord put the join off (wait), the account is in as many servers as Discord allows (full), it is banned
 * from this one (banned), or Discord gave another reason (join). Not linked: that Discord account let in as many Alto
 * accounts as one may (used).
 */
export type DiscordFinishError = "declined" | "expired" | "other-account" | "not-configured" | "discord" | "busy" | "wait" | "full" | "banned" | "join" | "used";

/** Discord's answer is about Discord (too many calls, an error of its own), not about this person. */
const isBusy = (status: number) => status === 429 || status >= 500;

/** Why Discord didn't add them: its error codes 30001 (at the most servers) and 40007 (banned). */
function joinError(status: number, code: unknown): DiscordFinishError {
  if (isBusy(status)) return "wait";
  return code === 30001 ? "full" : code === 40007 ? "banned" : "join";
}

/** `back`: where the person was going, when the flow says it. */
export type DiscordFinish = { back: string; error?: undefined } | { error: DiscordFinishError; back?: string };

/**
 * Discord's callback for `user` (the browser's signed-in account): takes the flow, exchanges the code, learns the
 * Discord account, adds it to the server when it isn't in it, and links it. Answers the path to go back to, with why
 * they aren't in when they aren't.
 */
export async function discordFinish(
  store: DiscordStore,
  env: DiscordEnv,
  user: string,
  state: string,
  code: string,
  redirect: string,
  log: Log,
  keep: (p: Promise<unknown>) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<DiscordFinish> {
  if (!STATE.test(state) || code.length > 512) return { error: "expired" };
  const flow = await store.discordTake(state);
  if (!flow) return { error: "expired" };
  if (flow.user !== user) {
    log("discord-link-refused", { reason: "other-account" });
    return { error: "other-account" };
  }
  const { back } = flow;
  if (!code) return { error: "declined", back };
  if (!env.ALTO_DISCORD_CLIENT_ID || !env.ALTO_DISCORD_CLIENT_SECRET || !env.ALTO_DISCORD_BOT_TOKEN) return { error: "not-configured", back };
  const basic = `Basic ${btoa(`${env.ALTO_DISCORD_CLIENT_ID}:${env.ALTO_DISCORD_CLIENT_SECRET}`)}`;
  let token: string;
  try {
    const res = await patiently(fetchImpl, `${API}/oauth2/token`, () => ({
      method: "POST",
      headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: flow.verifier }),
    }));
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; scope?: unknown } | null;
    const scopes = typeof body?.scope === "string" ? body.scope.split(" ") : [];
    if (!res.ok || typeof body?.access_token !== "string" || !scopes.includes("identify") || !scopes.includes("guilds.join")) {
      log("discord-link-failed", { step: "token", status: res.status });
      return { error: isBusy(res.status) ? "busy" : "discord", back };
    }
    token = body.access_token;
  } catch (e) {
    log("discord-link-failed", { step: "token", error: e instanceof Error ? e.name : "unknown" });
    return { error: "busy", back };
  }
  // The person's token is needed only for these two calls: revoked after, whatever happens.
  const revoke = () =>
    keep(
      fetchImpl(`${API}/oauth2/token/revoke`, {
        method: "POST",
        headers: { Authorization: basic, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token, token_type_hint: "access_token" }),
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).then((r) => r.body?.cancel(), () => {}),
    );
  try {
    const me = await patiently(fetchImpl, `${API}/users/@me`, () => ({ headers: { Authorization: `Bearer ${token}` } }));
    const id = ((await me.json().catch(() => null)) as { id?: unknown } | null)?.id;
    if (!me.ok || typeof id !== "string" || !SNOWFLAKE.test(id)) {
      log("discord-link-failed", { step: "me", status: me.status });
      return { error: isBusy(me.status) ? "busy" : "discord", back };
    }
    // 201: added; 204: already in it.
    const join = await patiently(fetchImpl, `${API}/guilds/${DISCORD_GUILD}/members/${id}`, () => ({
      method: "PUT",
      headers: { Authorization: `Bot ${env.ALTO_DISCORD_BOT_TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ access_token: token }),
    })).catch(() => undefined);
    const added = join?.status === 201;
    let error: DiscordFinishError | undefined;
    if (!added && join?.status !== 204) {
      const code = ((await join?.json().catch(() => null)) as { code?: unknown } | null | undefined)?.code;
      error = joinError(join?.status ?? 503, code);
      log("discord-link-failed", { step: "join", status: join?.status ?? 0, ...(typeof code === "number" ? { code } : {}) });
      // Put off, they may be in it already: that is asked under a limit of its own.
      if (error === "wait" && (await guildMember(env, id, log, fetchImpl))) error = undefined;
    }
    const moved = await store.discordLink(user, id, !error);
    if (moved === "used") {
      log("discord-link-refused", { reason: "used" });
      return { error: "used", back };
    }
    log("discord-linked", { joined: added, moved, member: !error });
    return error ? { error, back } : { back };
  } catch (e) {
    log("discord-link-failed", { step: "link", error: e instanceof Error ? e.name : "unknown" });
    return { error: "busy", back };
  } finally {
    revoke();
  }
}
