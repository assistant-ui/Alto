// Mail's LiveWorker (alto.actors.Mail): the person's home file, and the page's only door to their mail. Read-only:
// nothing here sends, drafts, labels, archives, deletes or marks mail read.
//
// Where the mail comes from (MailSource): the person's Gmail, signed in from this file with the
// host's sign-in (env.alto.oauth(gmail)): the page signs in with liveWorker.oauth(gmail),
// the host keeps the sign-in itself, outside this backend, and this code only asks for a token. The Google OAuth client is the
// publisher's (its secrets GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) or the one the file's owner gave the host. Until a
// sign-in, none: the page asks for it.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): mail is shown to the person
// in this app and goes nowhere else. status(), folders(), list(query, { limit, after }), message(id), forgetKept() (after a
// sign-out).
//
// Offline first: every list and message read is kept here (sealed), so the page still has
// what was read when the source can't answer (the account signed out, Google down, offline); the page keeps
// its own copy for when this file can't be reached. Errors carry a code and a message with no mail in them; nothing
// logs mail.
import { DurableObject } from "cloudflare:workers";
import { GoogleAccount, type OAuthHost } from "../../../shared/google/account";
import { Vault } from "../../../shared/google/vault";
import { GMAIL, GoogleSource } from "./google";
import { MailError, type MailFolder, type MailList, type MailMessage, type MailSource, type MailSummary } from "./types";
import { ownerInApp, type Caller } from "../../../shared/owner-in-app";

export type { InnerMessage, MailBody, MailFolder, MailList, MailMessage, MailPart, MailSummary } from "./types";

export interface Status {
  /** Where this file reads mail from now. */
  source: "google" | "none";
  accounts?: { account: string; kind: string; label?: string }[];
}

/** An answer with when it was read; `stale` (why the source couldn't answer) when it is this file's kept copy. */
export type Kept<T> = T & { at: number; stale?: string };
/** A message's thread that couldn't be read just now: why, and when what is shown of it was read, if any of it was. */
export type Late = { why: string; at?: number };

const whyOf = (e: unknown) => (e instanceof Error ? e.message : "The mail couldn't be read.");

type AltoHost = OAuthHost & { caller(): Caller | undefined; instance?: { className?: string; name?: string; owner?: string }; sealKey?(): Promise<string | undefined> };

const MAX_LIMIT = 50;
const KEEP_LISTS = 40;
const KEEP_MESSAGES = 500;
const MAX_KEPT_CHARS = 2_000_000;
/** What a kept message's key starts with. A message kept is not read again, so what changes in one takes a new version here. */
const MESSAGES = "message:v3";

export class Mail extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`);
    // Messages of another version, which nothing reads.
    sql.exec(`DELETE FROM kept WHERE kind = 'message' AND key NOT GLOB ?`, `${MESSAGES}:*`);
    return sql;
  })();

  get #alto(): AltoHost | undefined {
    return (this.env as { alto?: AltoHost }).alto;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    if (!ownerInApp(this.#alto?.caller())) throw new MailError("forbidden", "Only this file's owner reads its mail, in the Mail app.");
  }

  #openVault = Vault.kept(() => {
    // Bound to this file: its instance (class, key, owner) as the platform names it.
    const i = this.#alto?.instance;
    const file = i?.name ? `${i.className ?? "Mail"}:${i.name}:${i.owner ?? ""}` : String(this.ctx.id ?? "");
    return Vault.forApp((this.env as Record<string, unknown>).MAIL_VAULT_KEY, this.#alto, file, "appos-mail-vault-v1" /* a salt: sealed vaults derive from it, so it stays */);
  });

  #google() {
    return new GoogleAccount(GMAIL, this.#alto);
  }

  async #source(): Promise<MailSource | undefined> {
    const google = this.#google();
    if (await google.connected()) return new GoogleSource(google);
    return undefined;
  }

  async #needSource(): Promise<MailSource> {
    const s = await this.#source();
    if (!s) throw new MailError("no-source", "Sign in to Gmail first.");
    return s;
  }

  // ---- What was read, kept

  /** How often what was kept was dropped (forgetKept): what was asked for before that isn't kept after it. */
  #forgotten = 0;

  async #keep(kind: "list" | "message" | "thread", key: string, value: unknown, forgotten: number) {
    let body = JSON.stringify(value);
    if (body.length > MAX_KEPT_CHARS) return;
    const vault = await this.#openVault();
    if (vault) body = await vault.seal(`kept:${key}`, body);
    if (forgotten !== this.#forgotten) return;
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
  async #read<T extends object>(kind: "list" | "message" | "thread", key: string, live: () => Promise<T>, opts: { keptFirst?: boolean } = {}): Promise<Kept<T>> {
    if (opts.keptFirst) {
      const kept = await this.#kept<T>(key);
      if (kept) return { ...kept.value, at: kept.at };
    }
    const forgotten = this.#forgotten;
    try {
      const value = await live();
      await this.#keep(kind, key, value, forgotten);
      return { ...value, at: Date.now() };
    } catch (e) {
      const kept = await this.#kept<T>(key);
      if (!kept) throw e;
      return { ...kept.value, at: kept.at, stale: whyOf(e) };
    }
  }

  // ---- The page (RPC)

  async status(): Promise<Status> {
    this.#person();
    const source = await this.#source();
    let accounts: Status["accounts"];
    try {
      accounts = source ? await source.accounts() : undefined;
    } catch {
      accounts = undefined;
    }
    return { source: source?.kind ?? "none", ...(accounts && { accounts }) };
  }

  async folders(): Promise<MailFolder[]> {
    this.#person();
    const source = await this.#needSource();
    return (await this.#read("list", `folders:${source.kind}`, async () => ({ folders: await source.folders() }))).folders;
  }

  /** One page of the list; `after` (an answer's own) is where the next one starts. */
  async list(query: unknown, opts?: { limit?: unknown; after?: unknown }): Promise<Kept<MailList>> {
    this.#person();
    const q = typeof query === "string" ? query.trim().slice(0, 500) : "";
    const limit = Number.isInteger(opts?.limit) ? Math.min(Math.max(opts!.limit as number, 1), MAX_LIMIT) : 25;
    const after = typeof opts?.after === "string" ? opts.after.slice(0, 500) : "";
    const source = await this.#needSource();
    return this.#read("list", `list:${source.kind}:${limit}:${after}:${q}`, () => source.list(q, limit, after));
  }

  /**
   * One message. A message doesn't change once read, so the kept copy answers first; `refresh` reads it again. Its thread
   * does, by each reply, so it is asked for every time. (Messages kept before Dec 31, 2026 have it in them.)
   */
  async message(id: unknown, opts?: { refresh?: unknown }): Promise<Kept<{ message: MailMessage & { text: string }; late?: Late }>> {
    this.#person();
    if (typeof id !== "string" || id.length > 500) throw new MailError("invalid", "Name a message.");
    const source = await this.#needSource();
    const read = await this.#read<{ message: Omit<MailMessage, "thread"> & Partial<MailMessage> }>("message", `${MESSAGES}:${source.kind}:${id}`, async () => ({ message: await source.message(id) }), { keptFirst: opts?.refresh !== true });
    const { threadId, thread: before = [] } = read.message;
    const got: { messages: MailSummary[]; at?: number; stale?: string } = threadId
      ? await this.#read("thread", `thread:${source.kind}:${threadId}`, async () => ({ messages: await source.thread(threadId) })).catch((e: unknown) => ({ messages: before, at: before.length ? read.at : undefined, stale: whyOf(e) }))
      : { messages: before };
    // A page opened before Dec 30, 2026 knows no parts, and shows this.
    return { ...read, ...(got.stale && { late: { why: got.stale, at: got.at } }), message: { ...read.message, thread: got.messages, text: "Reload Mail to read this email." } };
  }

  /** Drops every list and message kept from Gmail: the page calls it when the person signs out. */
  async forgetKept(): Promise<void> {
    this.#person();
    this.#forgotten++;
    this.#sql.exec(`DELETE FROM kept WHERE key LIKE '%:google:%' OR key LIKE 'list:google:%' OR key = 'folders:google'`);
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
