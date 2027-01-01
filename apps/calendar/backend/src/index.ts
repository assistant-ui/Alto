// Calendar's LiveWorker (alto.actors.Calendar): the person's home file, and the page's only door to their Google
// Calendar. Read-only: nothing here makes, changes or answers an event.
//
// The events come from the person's Google Calendar, signed in from this file with the host's sign-in
// (env.alto.oauth(googleCalendar)): the page signs in with
// liveWorker.oauth(googleCalendar), the host keeps the sign-in itself, outside this backend, and this code only asks for a
// token. The Google OAuth client is the publisher's (its secrets GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) or the one the
// file's owner gave the host. Until a sign-in, none: the page asks for it.
//
// The page's calls (RPC), the file's owner only and never an agent's CLI (caller().via): status(), addAccount(),
// forgetAccount(names), calendars(account), events(from, to, calendar, account). Only invite() also takes that owner in a locked screen.
import { DurableObject } from "cloudflare:workers";
import { realTime } from "../../../../packages/protocol/src/screen-types";
import { GoogleError, type GoogleAccount, type OAuthHost } from "../../../shared/google/account";
import { Accounts, type SignedIn } from "./accounts";
import { findInvite, listCalendars, listDay, listEvents, type CalendarEvent, type CalendarName, type InviteDay } from "./google";
import { ownerInApp, ownerMayLook, type Caller } from "../../../shared/owner-in-app";

export type { SignedIn } from "./accounts";
export type { Attendee, CalendarEvent, CalendarName, DayEvent, InviteDay } from "./google";

type AltoHost = OAuthHost & { caller(): Caller | undefined; members(): Promise<{ owner: string }> };

const instant = (value: unknown) => typeof value === "string" && value.length <= 64 && realTime(value) ? Date.parse(value) : NaN;

export class Calendar extends DurableObject {
  get #alto(): AltoHost | undefined {
    return (this.env as { alto?: AltoHost }).alto;
  }

  /** The person themself, in this app: not an agent's CLI, not the open web. */
  #person() {
    if (!ownerInApp(this.#alto?.caller())) throw new GoogleError("forbidden", "Only this file's owner reads its calendar, in the Calendar app.");
  }

  #accounts = new Accounts(this.ctx.storage.sql as never, () => this.#alto);

  /** Who is signed in, and a name that waits for an account (addAccount), if one does. */
  async status(): Promise<{ accounts: SignedIn[]; waiting?: string }> {
    this.#person();
    return this.#accounts.list();
  }

  /** The name for the page to sign another account in under. */
  async addAccount(): Promise<{ name: string }> {
    this.#person();
    return { name: await this.#accounts.add() };
  }

  /** The page signed these names out. */
  forgetAccount(names: unknown): void {
    this.#person();
    this.#accounts.forget(names);
  }

  /** An account's calendars, as Google Calendar lists them, the primary one first. Null: the account is signed out. */
  async calendars(account: unknown): Promise<{ calendars: CalendarName[] } | null> {
    this.#person();
    return this.#read(account, async (google) => ({ calendars: await listCalendars(google) }));
  }

  /** What `read` reads of an account, or null where it is signed out. */
  async #read<T>(account: unknown, read: (google: GoogleAccount) => Promise<T>): Promise<T | null> {
    try {
      return await read(await this.#accounts.open(account));
    } catch (e) {
      if (e instanceof GoogleError && e.code === "signed-out") return null;
      throw e;
    }
  }

  /** The events of one of an account's calendars from `from` to `to` (RFC 3339), at most 250; `more` when Google has more. Null: the account is signed out. */
  async events(from: unknown, to: unknown, calendar: unknown, account: unknown): Promise<{ events: CalendarEvent[]; more: boolean } | null> {
    this.#person();
    return this.#read(account, (google) => listEvents(google, from, to, calendar));
  }

  /** The browser supplies the local day boundaries as instants. Null means Google needs a sign-in. */
  async invite(input: { id?: string; at: string; start: string; end: string }): Promise<InviteDay | null> {
    const host = this.#alto;
    const caller = host?.caller();
    const owner = caller?.role === "viewer" ? (await host?.members())?.owner : undefined;
    if (!ownerMayLook(caller, owner)) throw new GoogleError("forbidden", "Only this file's owner can see their calendar.");

    const { id, at, start, end } = input ?? {};
    if (!Number.isFinite(instant(at))) throw new GoogleError("invalid", "Give the invite's start time.");
    const from = instant(start);
    const to = instant(end);
    // The page's two local days: a clock change adds up to 2 hours (Antarctica/Troll).
    if (!(to > from && to - from <= 50 * 60 * 60_000)) {
      throw new GoogleError("invalid", "Give a calendar window of at most two days.");
    }

    // The file's OAuth handle can give a viewer a token too. Only use it after checking who they are.
    try {
      const { accounts, unread } = await this.#accounts.all();
      if (!accounts.length) {
        if (unread) throw unread;
        return null;
      }
      const { invite, found } = await findInvite(accounts, id, at);
      // It may be in the one that couldn't be read. Without an id, it was looked up in none.
      if (unread && !["found", "no-id", "invalid-id"].includes(invite.state)) throw unread;
      // A moved invite needs a new window from the browser. Don't send the old day's calendar along with it.
      if (invite.state === "found" && !invite.event.allDay) {
        const { event } = invite;
        const begins = Date.parse(event.start);
        const ends = event.endTimeUnspecified ? begins : Date.parse(event.end);
        if (begins >= to || (begins < from && ends <= from)) return { ...invite, events: [], more: false };
      }
      const day = await listDay(accounts, start, end, id, found);
      return { ...invite, ...day, more: day.more || !!unread };
    } catch (e) {
      if (e instanceof GoogleError && (e.code === "signed-out" || e.code === "forbidden")) return null;
      throw e;
    }
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
