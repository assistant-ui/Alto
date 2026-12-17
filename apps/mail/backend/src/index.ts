// Mail's LiveWorker (appos.actors.Mail): the person's home file, and the page's only door to their mail. Read-only:
// nothing here sends, drafts, labels, archives, deletes or marks mail read.
//
// A file sign-in takes precedence. Otherwise the owner can grant this app access to the account connection.
// The page keeps the source explicit on each read so a sign-out cannot silently switch identities.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): mail is shown to the person
// in this app and goes nowhere else. status(), folders(), list(query, { limit, after }), message(id), forgetKept() (after a
// sign-out).
//
// File sign-ins only: every list and message read is kept here (sealed: shared/google/vault.ts), so the page still has
// what was read when the source can't answer (the account signed out, Google down, offline); the page keeps
// its own copy for when this file can't be reached. Errors carry a code and a message with no mail in them; nothing
// logs mail.
import { DurableObject } from "cloudflare:workers";
import { GoogleAccount, type OAuthHost } from "../../../shared/google/account";
import { retireRelaySignIn } from "../../../shared/google/legacy";
import { Vault } from "../../../shared/google/vault";
import { GMAIL, GoogleSource } from "./google";
import { MailError, type MailFolder, type MailList, type MailMessage, type MailSource } from "./types";

export type { MailFolder, MailList, MailMessage, MailSummary } from "./types";

export interface Status {
  /** Where this file reads mail from now. */
  source: "google" | "none";
  viaAccount?: boolean;
  accounts?: { account: string; kind: string; label?: string }[];
}

/** An answer with when it was read; `stale` (why the source couldn't answer) when it is this file's kept copy. */
export type Kept<T> = T & { at: number; stale?: string };

type Caller = { role?: string; via?: string; web?: boolean; signed?: boolean };
type Appos = OAuthHost & { caller(): Caller | undefined; instance?: { className?: string; name?: string; owner?: string }; sealKey?(): Promise<string | undefined> };

const MAX_LIMIT = 50;
const KEEP_LISTS = 40;
const KEEP_MESSAGES = 500;
const MAX_KEPT_CHARS = 2_000_000;

export class Mail extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL)`);
    return sql;
  })();

  get #appos(): Appos | undefined {
    return (this.env as { appos?: Appos }).appos;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    const c = this.#appos?.caller();
    if (c?.role !== "owner" || c.via || c.web || c.signed) throw new MailError("forbidden", "Only this file's owner reads its mail, in the Mail app.");
  }

  #openVault = Vault.kept(() => {
    // Bound to this file: its instance (class, key, owner) as the platform names it.
    const i = this.#appos?.instance;
    const file = i?.name ? `${i.className ?? "Mail"}:${i.name}:${i.owner ?? ""}` : String(this.ctx.id ?? "");
    return Vault.forApp((this.env as Record<string, unknown>).MAIL_VAULT_KEY, this.#appos, file, "appos-mail-vault-v1");
  });

  #google(viaAccount = false) {
    return new GoogleAccount(GMAIL, this.#appos, undefined, viaAccount);
  }

  async #source(): Promise<MailSource | undefined> {
    const google = this.#google();
    if (await google.connected()) return new GoogleSource(google);
    return undefined;
  }

  async #needSource(viaAccount: boolean): Promise<MailSource> {
    if (viaAccount) return new GoogleSource(this.#google(true));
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

  /** The sign-in Mail kept itself before the host's: revoked and deleted once (shared/google/legacy.ts). */
  #retired = false;

  async status(): Promise<Status> {
    this.#person();
    if (!this.#retired) this.#retired = await retireRelaySignIn(this.ctx.storage.sql, await this.#openVault()).catch(() => false);
    const source = await this.#source();
    if (!source) {
      const connection = await this.#google().connection();
      if (connection) return { source: "google", viaAccount: true, accounts: [{ account: connection.label, kind: "google" }] };
    }
    let accounts: Status["accounts"];
    try {
      accounts = source ? await source.accounts() : undefined;
    } catch {
      accounts = undefined;
    }
    return { source: source?.kind ?? "none", ...(accounts && { accounts }) };
  }

  async folders(viaAccount = false): Promise<MailFolder[]> {
    this.#person();
    const source = await this.#needSource(viaAccount);
    if (viaAccount) return source.folders();
    return (await this.#read("list", `folders:${source.kind}`, async () => ({ folders: await source.folders() }))).folders;
  }

  /** One page of the list; `after` (an answer's own) is where the next one starts. */
  async list(query: unknown, opts?: { limit?: unknown; after?: unknown }, viaAccount = false): Promise<Kept<MailList>> {
    this.#person();
    const q = typeof query === "string" ? query.trim().slice(0, 500) : "";
    const limit = Number.isInteger(opts?.limit) ? Math.min(Math.max(opts!.limit as number, 1), MAX_LIMIT) : 25;
    const after = typeof opts?.after === "string" ? opts.after.slice(0, 500) : "";
    const source = await this.#needSource(viaAccount);
    if (viaAccount) return { ...await source.list(q, limit, after), at: Date.now() };
    return this.#read("list", `list:${source.kind}:${limit}:${after}:${q}`, () => source.list(q, limit, after));
  }

  /** One message. A message doesn't change once read, so the kept copy answers first; `refresh` reads it again. */
  async message(id: unknown, opts?: { refresh?: unknown }, viaAccount = false): Promise<Kept<{ message: MailMessage }>> {
    this.#person();
    if (typeof id !== "string" || id.length > 500) throw new MailError("invalid", "Name a message.");
    const source = await this.#needSource(viaAccount);
    if (viaAccount) return { message: await source.message(id), at: Date.now() };
    return this.#read("message", `message:${source.kind}:${id}`, async () => ({ message: await source.message(id) }), { keptFirst: opts?.refresh !== true });
  }

  /** Drops every list and message kept from Gmail: the page calls it when the person signs out. */
  async forgetKept(): Promise<void> {
    this.#person();
    this.#sql.exec(`DELETE FROM kept WHERE key LIKE '%:google:%' OR key LIKE 'list:google:%' OR key LIKE 'message:google:%' OR key = 'folders:google'`);
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
