// Calendar's LiveWorker (appos.actors.Calendar): the person's home file, and the page's only door to their Google
// Calendar. Read-only: nothing here makes, changes or answers an event.
//
// The events come from the person's Google Calendar (google.ts), signed in from this file with apps' one Google sign-in
// (apps/shared/google, Mail's too), its tokens sealed here. The same code on every host: the Google OAuth client is the publisher's when its server secrets
// give one (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI), else the person's own, which the page asks
// for. Until a sign-in, none: the page asks for it.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): status(), events(from, to),
// event(id), and for Google googleClient(id, secret), googleStart(relay) (a sign-in through appOS Relay),
// googleFinish({ code, state, authorize_hash }), googleDisconnect(). Errors carry a message with no event in it; nothing
// logs an event.
import { DurableObject } from "cloudflare:workers";
import { GoogleAccount, GoogleError, publisherClient, type GoogleStatus } from "../../../shared/google/account";
import { Vault } from "../../../shared/google/vault";
import { GOOGLE_CALENDAR, getEvent, listEvents, type CalendarEvent } from "./google";

export type { CalendarEvent } from "./google";
export type { GoogleStatus } from "../../../shared/google/account";

type Caller = { role?: string; via?: string; web?: boolean; signed?: boolean };
type Appos = { caller(): Caller | undefined; instance?: { className?: string; name?: string; owner?: string }; sealKey?(): Promise<string | undefined> };

export class Calendar extends DurableObject {
  #sql = (() => {
    const sql = this.ctx.storage.sql;
    sql.exec(`CREATE TABLE IF NOT EXISTS sealed (name TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    return sql;
  })();
  #openVault = Vault.kept(() => {
    // The vault is bound to this file: its instance (class, key, owner) as the platform names it.
    const i = this.#appos?.instance;
    const file = i?.name ? `${i.className ?? "Calendar"}:${i.name}:${i.owner ?? ""}` : String(this.ctx.id ?? "");
    return Vault.forApp((this.env as Record<string, unknown>).CALENDAR_VAULT_KEY, this.#appos, file, "appos-calendar-vault-v1");
  });

  get #appos(): Appos | undefined {
    return (this.env as { appos?: Appos }).appos;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    const c = this.#appos?.caller();
    if (c?.role !== "owner" || c.via || c.web || c.signed) throw new GoogleError("forbidden", "Only this file's owner reads its calendar, in the Calendar app.");
  }

  async #google() {
    const store = {
      get: (name: string) => this.#sql.exec(`SELECT value FROM sealed WHERE name = ?`, name).toArray()[0]?.value as string | undefined,
      set: (name: string, value: string) => void this.#sql.exec(`INSERT INTO sealed (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value`, name, value),
      delete: (name: string) => void this.#sql.exec(`DELETE FROM sealed WHERE name = ?`, name),
    };
    return new GoogleAccount(GOOGLE_CALENDAR, store, await this.#openVault(), publisherClient(this.env as Record<string, unknown>));
  }

  async status(): Promise<{ google: GoogleStatus }> {
    this.#person();
    return { google: await (await this.#google()).status() };
  }

  /** The primary calendar's events from `from` to `to` (RFC 3339), at most 250; `more` when Google has more. */
  async events(from: unknown, to: unknown): Promise<{ events: CalendarEvent[]; more: boolean }> {
    this.#person();
    return listEvents(await this.#google(), from, to);
  }

  /** One event read again, whole; null when Google no longer has it or it was cancelled. */
  async event(id: unknown): Promise<{ event: CalendarEvent | null }> {
    this.#person();
    try {
      return { event: await getEvent(await this.#google(), id) };
    } catch (e) {
      if (e instanceof GoogleError && e.code === "not-found") return { event: null };
      throw e;
    }
  }

  async googleClient(id: unknown, secret: unknown): Promise<GoogleStatus> {
    this.#person();
    const google = await this.#google();
    await google.setClient(id, secret);
    return google.status();
  }

  /** `relay`: Calendar's own relay (appos.relay.url()), for a client that registered no other. */
  async googleStart(relay?: unknown): Promise<{ relay: string; authorize: string; claimState: string }> {
    this.#person();
    return (await this.#google()).start(relay);
  }

  async googleFinish(input: unknown): Promise<{ account: string }> {
    this.#person();
    return (await this.#google()).finish(input);
  }

  /** Signs Google Calendar out (revoked at Google) and forgets the person's client. */
  async googleDisconnect(): Promise<GoogleStatus> {
    this.#person();
    const google = await this.#google();
    await google.disconnect();
    return google.status();
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
