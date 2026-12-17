// Calendar's LiveWorker (appos.actors.Calendar): the person's home file, and the page's only door to their Google
// Calendar. Read-only: nothing here makes, changes or answers an event.
//
// A file sign-in takes precedence. Otherwise the owner can grant this app access to the account connection.
// The page keeps the source explicit on each read so a sign-out cannot silently switch identities.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): status(), events(from, to),
// event(id). Errors carry a message with no event in it; nothing logs an event.
import { DurableObject } from "cloudflare:workers";
import { GoogleAccount, GoogleError, type OAuthHost } from "../../../shared/google/account";
import { retireRelaySignIn } from "../../../shared/google/legacy";
import { Vault } from "../../../shared/google/vault";
import { GOOGLE_CALENDAR, getEvent, listEvents, type CalendarEvent } from "./google";

export type { CalendarEvent } from "./google";

type Caller = { role?: string; via?: string; web?: boolean; signed?: boolean };
type Appos = OAuthHost & { caller(): Caller | undefined; instance?: { className?: string; name?: string; owner?: string }; sealKey?(): Promise<string | undefined> };

export class Calendar extends DurableObject {
  /** The vault the sign-in Calendar kept itself was sealed in, to revoke and delete it once (shared/google/legacy.ts). */
  #openVault = Vault.kept(() => {
    const i = this.#appos?.instance;
    const file = i?.name ? `${i.className ?? "Calendar"}:${i.name}:${i.owner ?? ""}` : String(this.ctx.id ?? "");
    return Vault.forApp((this.env as Record<string, unknown>).CALENDAR_VAULT_KEY, this.#appos, file, "appos-calendar-vault-v1");
  });
  #retired = false;

  get #appos(): Appos | undefined {
    return (this.env as { appos?: Appos }).appos;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    const c = this.#appos?.caller();
    if (c?.role !== "owner" || c.via || c.web || c.signed) throw new GoogleError("forbidden", "Only this file's owner reads its calendar, in the Calendar app.");
  }

  #google(viaAccount = false) {
    return new GoogleAccount(GOOGLE_CALENDAR, this.#appos, undefined, viaAccount);
  }

  /** Who is signed in, when someone is. */
  async status(): Promise<{ account?: string; viaAccount?: boolean }> {
    this.#person();
    if (!this.#retired) this.#retired = await retireRelaySignIn(this.ctx.storage.sql, await this.#openVault()).catch(() => false);
    const account = await this.#google().account();
    if (account) return { account };
    const connection = await this.#google().connection();
    return connection ? { account: connection.label, viaAccount: true } : {};
  }

  /** The primary calendar's events from `from` to `to` (RFC 3339), at most 250; `more` when Google has more. */
  async events(from: unknown, to: unknown, viaAccount = false): Promise<{ events: CalendarEvent[]; more: boolean }> {
    this.#person();
    return listEvents(this.#google(viaAccount), from, to);
  }

  /** One event read again, whole; null when Google no longer has it or it was cancelled. */
  async event(id: unknown, viaAccount = false): Promise<{ event: CalendarEvent | null }> {
    this.#person();
    try {
      return { event: await getEvent(this.#google(viaAccount), id) };
    } catch (e) {
      if (e instanceof GoogleError && e.code === "not-found") return { event: null };
      throw e;
    }
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
