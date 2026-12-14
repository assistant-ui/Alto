// Mail's LiveWorker (appos.actors.Mail): the person's home file, and the page's only door to their mail. Read-only:
// nothing here sends, drafts, labels, archives, deletes or marks mail read.
//
// Where the mail comes from (types.ts MailSource): the person's Gmail (google.ts), signed in from this file with apps' one
// Google sign-in (apps/shared/google), its tokens sealed here. The same code on every host: the Google OAuth client is the publisher's when its server
// secrets give one (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI), else the person's own, which the page
// asks for. Until a sign-in, none: the page asks for it.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): mail is shown to the person
// in this app and goes nowhere else. status(), folders(), list(query, { limit }), message(id), and for Google
// googleClient(id, secret), googleStart() (a sign-in through appOS Relay), googleFinish({ code, state, authorize_hash }), googleDisconnect().
//
// Offline first: every list and message read is kept here (sealed when the publisher gives a vault key), so the page still has
// what was read when the source can't answer (the account signed out, Google down, offline); the page keeps
// its own copy for when this file can't be reached. Errors carry a code and a message with no mail in them; nothing
// logs mail.
import { DurableObject } from "cloudflare:workers";
import { GoogleAccount, publisherClient, type GoogleStatus } from "../../../shared/google/account";
import { Vault } from "../../../shared/google/vault";
import { GMAIL, GoogleSource } from "./google";
import { MailError, type MailFolder, type MailList, type MailMessage, type MailSource } from "./types";

export type { MailFolder, MailList, MailMessage, MailSummary } from "./types";
export type { GoogleStatus } from "../../../shared/google/account";

export interface Status {
  /** Where this file reads mail from now. */
  source: "google" | "none";
  google?: GoogleStatus;
  accounts?: { account: string; kind: string; label?: string }[];
}

/** An answer with when it was read; `stale` (why the source couldn't answer) when it is this file's kept copy. */
export type Kept<T> = T & { at: number; stale?: string };

type Caller = { role?: string; via?: string; web?: boolean; signed?: boolean };
type Appos = { caller(): Caller | undefined; instance?: { className?: string; name?: string; owner?: string } };

const MAX_LIMIT = 50;
const KEEP_LISTS = 40;
const KEEP_MESSAGES = 500;
const MAX_KEPT_CHARS = 2_000_000;

export class Mail extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS sealed (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    sql.exec(`CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`);
    return sql;
  })();
  #vault: Promise<Vault | undefined> | undefined;

  get #appos(): Appos | undefined {
    return (this.env as { appos?: Appos }).appos;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    const c = this.#appos?.caller();
    if (c?.role !== "owner" || c.via || c.web || c.signed) throw new MailError("forbidden", "Only this file's owner reads its mail, in the Mail app.");
  }

  #openVault() {
    // Bound to this file: its instance (class, key, owner) as the platform names it.
    const i = this.#appos?.instance;
    const file = i?.name ? `${i.className ?? "Mail"}:${i.name}:${i.owner ?? ""}` : String(this.ctx.id ?? "");
    this.#vault ??= Vault.open((this.env as Record<string, unknown>).MAIL_VAULT_KEY, file, "appos-mail-vault-v1");
    return this.#vault;
  }

  async #google() {
    const store = {
      get: (name: string) => this.#sql.exec(`SELECT value FROM sealed WHERE name = ?`, name).toArray()[0]?.value as string | undefined,
      set: (name: string, value: string) => void this.#sql.exec(`INSERT INTO sealed (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value`, name, value),
      delete: (name: string) => void this.#sql.exec(`DELETE FROM sealed WHERE name = ?`, name),
    };
    return new GoogleAccount(GMAIL, store, await this.#openVault(), publisherClient(this.env as Record<string, unknown>));
  }

  async #source(): Promise<MailSource | undefined> {
    const google = await this.#google();
    if (await google.connected()) return new GoogleSource(google);
    return undefined;
  }

  async #needSource(): Promise<MailSource> {
    const s = await this.#source();
    if (!s) throw new MailError("no-source", "Connect your mail first.");
    return s;
  }

  // ---- What was read, kept

  async #keep(kind: "list" | "message", key: string, value: unknown) {
    let body = JSON.stringify(value);
    if (body.length > MAX_KEPT_CHARS) return;
    const vault = await this.#openVault();
    if (vault) body = await vault.seal(`kept:${key}`, body);
    const at = Date.now();
    this.#sql.exec(`INSERT INTO kept (key, kind, at, body) VALUES (?, ?, ?, ?) ON CONFLICT (key) DO UPDATE SET at = excluded.at, body = excluded.body`, key, kind, at, body);
    const most = kind === "list" ? KEEP_LISTS : KEEP_MESSAGES;
    this.#sql.exec(`DELETE FROM kept WHERE kind = ? AND key NOT IN (SELECT key FROM kept WHERE kind = ? ORDER BY at DESC LIMIT ?)`, kind, kind, most);
  }

  async #kept<T>(key: string): Promise<{ at: number; value: T } | undefined> {
    const row = this.#sql.exec(`SELECT at, body FROM kept WHERE key = ?`, key).toArray()[0];
    if (!row) return undefined;
    let body: string | undefined = row.body as string;
    const vault = await this.#openVault();
    if (vault) body = await vault.open(`kept:${key}`, body);
    if (body === undefined || !body.startsWith("{")) return undefined;
    return { at: row.at as number, value: JSON.parse(body) as T };
  }

  /** Live from the source, kept; or, when the source can't answer, what was kept, with why. */
  async #read<T extends object>(kind: "list" | "message", key: string, live: () => Promise<T>, opts: { keptFirst?: boolean } = {}): Promise<Kept<T>> {
    if (opts.keptFirst) {
      const kept = await this.#kept<T>(key);
      if (kept) return { ...kept.value, at: kept.at };
    }
    try {
      const value = await live();
      await this.#keep(kind, key, value);
      return { ...value, at: Date.now() };
    } catch (e) {
      const kept = await this.#kept<T>(key);
      if (!kept) throw e;
      return { ...kept.value, at: kept.at, stale: e instanceof Error ? e.message : "The mail couldn't be read." };
    }
  }

  // ---- The page (RPC)

  async status(): Promise<Status> {
    this.#person();
    const source = await this.#source();
    const google = await (await this.#google()).status();
    let accounts: Status["accounts"];
    try {
      accounts = source ? await source.accounts() : undefined;
    } catch {
      accounts = undefined;
    }
    return { source: source?.kind ?? "none", google, ...(accounts && { accounts }) };
  }

  async folders(): Promise<MailFolder[]> {
    this.#person();
    const source = await this.#needSource();
    return (await this.#read("list", `folders:${source.kind}`, async () => ({ folders: await source.folders() }))).folders;
  }

  async list(query: unknown, opts?: { limit?: unknown }): Promise<Kept<MailList>> {
    this.#person();
    const q = typeof query === "string" ? query.trim().slice(0, 500) : "";
    const limit = Number.isInteger(opts?.limit) ? Math.min(Math.max(opts!.limit as number, 1), MAX_LIMIT) : 25;
    const source = await this.#needSource();
    return this.#read("list", `list:${source.kind}:${limit}:${q}`, () => source.list(q, limit));
  }

  /** One message. A message doesn't change once read, so the kept copy answers first; `refresh` reads it again. */
  async message(id: unknown, opts?: { refresh?: unknown }): Promise<Kept<{ message: MailMessage }>> {
    this.#person();
    if (typeof id !== "string" || id.length > 500) throw new MailError("invalid", "Name a message.");
    const source = await this.#needSource();
    return this.#read("message", `message:${source.kind}:${id}`, async () => ({ message: await source.message(id) }), { keptFirst: opts?.refresh !== true });
  }

  async googleClient(id: unknown, secret: unknown): Promise<GoogleStatus> {
    this.#person();
    const google = await this.#google();
    await google.setClient(id, secret);
    return google.status();
  }

  /** `relay`: Mail's own relay (appos.relay.url()), for a client that registered no other. */
  async googleStart(relay?: unknown): Promise<{ relay: string; authorize: string; claimState: string }> {
    this.#person();
    return (await this.#google()).start(relay);
  }

  async googleFinish(input: unknown): Promise<{ account: string }> {
    this.#person();
    return (await this.#google()).finish(input);
  }

  /** Signs Gmail out (revoked at Google), forgets the person's client, and drops every list and message kept from it. */
  async googleDisconnect(): Promise<GoogleStatus> {
    this.#person();
    const google = await this.#google();
    await google.disconnect();
    this.#sql.exec(`DELETE FROM kept WHERE key LIKE '%:google:%' OR key LIKE 'list:google:%' OR key LIKE 'message:google:%' OR key = 'folders:google'`);
    return google.status();
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
