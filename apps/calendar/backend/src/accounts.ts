// The Google accounts signed in from this file. The host keeps each sign-in under a name of this app's own (the OAuth
// client's `account`): the first has none, which is the one sign-in a file had before there could be more. Here is which
// name is whose: the address Google gives for it. Only the file's owner is ever told one.
//
// Nothing is read under a name before the token is known to be that account's. A host from before it could keep several, as
// after a release is taken back, answers the first account's token under every name.
//
// Letting Calendar change an account's events is a sign-in of its own with the wider scope, under another name of the same
// account: the one that reads stays as it is, whatever becomes of it (writer()).
//
// An account whose sign-in ended stays, as one that can't be read, until it is signed in again or disconnected: its events
// would go without a word else. It is signed in again as any other is, under a name that waits (add()), as the person may
// pick somebody else at Google. The new sign-in then takes its place (#renew()).
import type { OAuthClient } from "@alto-os/sdk";
import { GoogleAccount, GoogleError, type OAuthHost } from "../../../shared/google/account";
import { googleCalendarChanges } from "../../../shared/google/clients";
import { GOOGLE_CALENDAR } from "./google";

/** One account. `names`: of each sign-in with it, more than one where it was picked twice. `problem`: why it can't be read now. `ended`: its sign-in is over. `writes`: the person lets Calendar change its events. */
export type SignedIn = { names: string[]; address: string; problem?: string; ended?: true; writes?: true };
type Row = { name: string; address: string | null };
type Sql = { exec(query: string, ...bindings: unknown[]): { toArray(): Record<string, unknown>[] } };

const MOST = 20;
const WRONG = "This file’s host can’t keep this account right now. Try again later.";

/** A number no name has yet. */
const nextOf = (rows: Row[]) => Math.max(...rows.map((row) => Number(row.name.slice(1)) || 0)) + 1;
const isUnread = (account: Pick<SignedIn, "problem" | "ended">) => !!account.problem || !!account.ended;
const isEnded = (e: unknown) => e instanceof GoogleError && e.code === "signed-out";

export class Accounts {
  readonly #sql: Sql;
  readonly #host: () => OAuthHost | undefined;
  /** The token last known to be its account's, by name. */
  readonly #known = new Map<string, string>();

  constructor(sql: Sql, host: () => OAuthHost | undefined) {
    this.#sql = sql;
    this.#host = host;
    sql.exec("CREATE TABLE IF NOT EXISTS accounts (name TEXT PRIMARY KEY, address TEXT)");
    sql.exec("INSERT OR IGNORE INTO accounts (name) VALUES ('')");
  }

  #rows(): Row[] {
    return this.#sql.exec("SELECT name, address FROM accounts ORDER BY rowid").toArray() as Row[];
  }

  /** `address` is who is signed in under `name`, which was `was`'s as this was asked: it may have been signed out since. Answers where `was` is now, if it had to go. */
  #keep({ name, address: was }: Row, address: string): string | undefined {
    const rows = this.#rows();
    if (was === address || rows.find((row) => row.name === name)?.address !== was) return undefined;
    this.#sql.exec("UPDATE accounts SET address = ? WHERE name = ?", address, name);
    if (was === null || rows.some((row) => row.name !== name && row.address === was)) return undefined;
    // The first sign-in of a file ended, and somebody else signed in there.
    const to = `e${nextOf(rows)}`;
    this.#sql.exec("INSERT INTO accounts (name, address) VALUES (?, ?)", to, was);
    return to;
  }

  /** `address` is signed in under `name`, and `ended` are sign-ins of it that are over: those go, and `name` stands where the first of them all did. */
  #renew(ended: string[], name: string, address: string) {
    const its = this.#rows().flatMap((row) => (row.address === address ? [row.name] : []));
    // Disconnected meanwhile.
    if (!its.includes(name)) return;
    const over = its.filter((n) => ended.includes(n));
    const [first] = its;
    for (const n of over) if (n !== first) this.#sql.exec("DELETE FROM accounts WHERE name = ?", n);
    if (first !== undefined && over.includes(first)) {
      this.#sql.exec("DELETE FROM accounts WHERE name = ?", name);
      this.#sql.exec("UPDATE accounts SET name = ? WHERE name = ?", name, first);
    }
    this.#sql.exec("INSERT OR IGNORE INTO accounts (name) VALUES ('')");
  }

  #token(name: string, scopes: OAuthClient = GOOGLE_CALENDAR.client) {
    const client = { ...scopes, ...(name && { account: name }) };
    return new GoogleAccount({ ...GOOGLE_CALENDAR, client }, this.#host()).token();
  }

  /** What is signed in under `name` now: its token, and whose it is. Undefined: nothing. */
  async #signedIn(name: string): Promise<{ token: string; address: string } | undefined> {
    const token = await this.#token(name);
    return token === undefined ? undefined : { token, address: await this.#address(token) };
  }

  /** Whose token it is. */
  async #address(token: string): Promise<string> {
    const address = await this.#with(token).account();
    // That is what account() says where Google names nobody: two accounts would be one.
    if (!address || address === GOOGLE_CALENDAR.service) throw new GoogleError("google", "Google didn’t say whose account this is.");
    return address;
  }

  /** Google with this token alone: never another one the host may answer by the next call. */
  #with(token: string) {
    return new GoogleAccount(GOOGLE_CALENDAR, { oauth: () => ({ token: async () => token }) });
  }

  /** Every account signed in, and those whose sign-in ended, in the order they were added, and a name to sign in the next one under, if one waits. */
  async list(): Promise<{ accounts: SignedIn[]; waiting?: string }> {
    const rows = this.#rows();
    const now = await Promise.all(rows.map((row) => this.#signedIn(row.name).then((is) => ({ row, is }), (e: unknown) => ({ row, e }))));
    const accounts = new Map<string, SignedIn>();
    const add = (name: string, address: string, unread: Pick<SignedIn, "problem" | "ended"> = {}) => {
      const had = accounts.get(address);
      if (!had) accounts.set(address, { names: [name], address, ...unread });
      // One that can be read stands for the account.
      else if (isUnread(had) && !isUnread(unread)) accounts.set(address, { names: [name, ...had.names], address });
      else had.names.push(name);
    };
    const ended: string[] = [];
    for (const n of now) {
      const { name, address: was } = n.row;
      if ("e" in n) {
        if (!was) continue;
        add(name, was, { problem: n.e instanceof Error ? n.e.message : String(n.e) });
      } else if (n.is) {
        // Somebody else's token under a name that is taken: the host doesn't know names. Another account only ever comes under a free one.
        if (name && was && n.is.address !== was) add(name, was, { problem: WRONG });
        else {
          const gone = this.#keep(n.row, n.is.address);
          if (was && gone) add(gone, was, { ended: true });
          this.#known.set(name, n.is.token);
          add(name, n.is.address);
        }
      } else if (was) {
        ended.push(name);
        add(name, was, { ended: true });
      }
    }
    for (const account of accounts.values()) {
      if (isUnread(account)) continue;
      const [name = ""] = account.names;
      if (account.names.some((n) => ended.includes(n))) this.#renew(ended, name, account.address);
      account.names = account.names.filter((n) => !ended.includes(n));
    }
    const failed = now.find((n) => "e" in n);
    if (!accounts.size && failed && "e" in failed) throw failed.e;
    for (const account of accounts.values())
      for (const name of account.names) if (await this.#token(name, googleCalendarChanges).catch(() => undefined)) account.writes = true;
    return { accounts: [...accounts.values()], waiting: this.#rows().find((row) => row.address === null)?.name };
  }

  /** The name to sign another account in under: one that has none yet, else a new one. Never one with a sign-in, which that would replace. */
  async add(): Promise<string> {
    for (const { name, address } of this.#rows()) if (address === null && (await this.#token(name)) === undefined) return name;
    const rows = this.#rows();
    if (rows.length >= MOST) throw new GoogleError("full", `A file takes at most ${MOST} accounts.`);
    // g0 is never given out: a host with a token for it doesn't know names, and has one for every name.
    if ((await this.#token("g0")) !== undefined) throw new GoogleError("unsupported", "This file’s host keeps one Google account.");
    const from = nextOf(rows);
    for (let n = from; n < from + MOST; n++) {
      // One taken off the list whose sign-in stayed has it still.
      if ((await this.#token(`g${n}`)) !== undefined) continue;
      this.#sql.exec("INSERT OR IGNORE INTO accounts (name) VALUES (?)", `g${n}`);
      return `g${n}`;
    }
    throw new GoogleError("full", "Sign-ins that were taken off the list are still there. Try again later.");
  }

  /** These were signed out: the names are nobody's. */
  forget(names: unknown) {
    if (!Array.isArray(names) || !names.every((name) => typeof name === "string")) throw new GoogleError("invalid", "Name the sign-ins.");
    for (const name of names as string[]) {
      this.#known.delete(name);
      this.#sql.exec(name ? "DELETE FROM accounts WHERE name = ?" : "UPDATE accounts SET address = NULL WHERE name = ?", name);
    }
  }

  /** Google as the account under `name`, once the token is known to be that account's. */
  async open(name: unknown): Promise<GoogleAccount> {
    const row = this.#rows().find((r) => r.name === name);
    if (!row) throw new GoogleError("invalid", "Name an account.");
    const token = await this.#token(row.name);
    if (token === undefined) throw new GoogleError("signed-out", "Sign in to Google Calendar first.");
    const google = this.#with(token);
    if (this.#known.get(row.name) === token) return google;
    const address = await this.#address(token);
    if (row.name && address !== row.address) throw new GoogleError("wrong-account", WRONG);
    if (!row.name) this.#keep(row, address);
    this.#known.set(row.name, token);
    return google;
  }

  /**
   * Google as the account `address`, to change its events: with a sign-in that allows it, whose token Google has just said
   * is that account's. Every request of the change goes with that very token.
   */
  async writer(address: unknown): Promise<GoogleAccount> {
    const names = this.#rows().filter((row) => row.address !== null && row.address === address).map((row) => row.name);
    if (!names.length) throw new GoogleError("invalid", "Name an account.");
    for (const name of names) {
      const token = await this.#token(name, googleCalendarChanges);
      if (token !== undefined && (await this.#address(token)) === address) return this.#with(token);
    }
    const tokens = await Promise.all(names.map((name) => this.#token(name)));
    if (tokens.every((token) => token === undefined)) throw new GoogleError("read-only", `Google’s sign-in for ${address} has ended. Sign in again first.`);
    throw new GoogleError("read-only", `Calendar may only read ${address}. Let it change events first.`);
  }

  /** Google as every account that can be read, those whose sign-in ended, and why another can't be read, if one can't. */
  async all(): Promise<{ accounts: GoogleAccount[]; addresses: string[]; ended: string[]; unread?: Error }> {
    const opened = await Promise.all(
      this.#rows().map(async ({ name, address }) => {
        try {
          return { name, is: await this.open(name) };
        } catch (e) {
          // A name that waits for an account.
          if (address === null && isEnded(e)) return undefined;
          return { name, is: e instanceof Error ? e : new Error(String(e)) };
        }
      }),
    );
    const rows = this.#rows();
    const accounts = new Map<string, GoogleAccount | Error>();
    for (const o of opened) {
      if (!o) continue;
      const account = rows.find((row) => row.name === o.name)?.address ?? o.name;
      // One sign-in that can be read is enough for its account.
      const had = accounts.get(account);
      if (!had || isEnded(had) || (had instanceof Error && !(o.is instanceof Error))) accounts.set(account, o.is);
    }
    const all = [...accounts.values()];
    const addresses = [...accounts].flatMap(([address, is]) => (is instanceof GoogleAccount ? [address] : []));
    const ended = [...accounts].flatMap(([address, is]) => (isEnded(is) ? [address] : []));
    return { accounts: all.filter((a): a is GoogleAccount => a instanceof GoogleAccount), addresses, ended, unread: all.find((a): a is Error => a instanceof Error && !isEnded(a)) };
  }
}
