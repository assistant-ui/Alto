// Changing Google Calendar (calendar.events), for an account whose person allowed it (accounts.ts, writer): how each change
// of writes.ts is asked of Google. Google is given the version just read (its etag), so what changes between the two
// requests is never written over.
import { GoogleError, type GoogleAccount } from "../../../shared/google/account";
import { calendarPath, ID, toEvent, type CalendarEvent, type GoogleEvent } from "./google";
import { checkTold, guestsOf, has, same, type CalendarWriter, type Outcome, type Time } from "./writes";

function eventPath(calendar: string, id: unknown) {
  if (typeof id !== "string" || !ID.test(id) || id === "." || id === "..") throw new GoogleError("invalid", "Name an event.");
  return `${calendarPath(calendar)}/events/${encodeURIComponent(id)}`;
}

/** As Google takes a time. What the other form would have is emptied, for an event that had it. */
const google = (t: Time, timeZone: string | undefined) => {
  const one = (value: string) => (t.allDay ? { date: value, dateTime: null, timeZone: null } : { dateTime: value, date: null, ...(timeZone && { timeZone }) });
  return { start: one(t.start), end: one(t.end) };
};

/** Google writes to everybody invited, or to nobody. */
const updates = (tell: string[]) => `sendUpdates=${tell.length ? "all" : "none"}`;

const CHANGED = "This event changed meanwhile, so nothing was done.";
const GONE = "This event isn’t there any more.";

/** What came of a change, for the page: a refusal is an answer, with its words. */
async function outcome(work: () => Promise<Outcome>): Promise<Outcome> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof GoogleError) || e.code === "invalid") throw e;
    if (e.code === "gone" || e.code === "not-found") return { not: "gone", text: GONE };
    if (e.code === "unclear" || e.code === "read-only") return { not: e.code, text: e.message };
    return { not: "refused", text: e.message };
  }
}

/** The event as Google has it. One taken off is "gone", for a single occurrence too. */
async function read(account: GoogleAccount, path: string): Promise<GoogleEvent> {
  const raw = await account.get(path);
  if (raw.status === "cancelled") throw new GoogleError("gone", GONE);
  return raw;
}

/**
 * Does `work` to an event that is still what was seen. An answer of a guest's between the reading and the writing makes
 * Google refuse once: then both are done again.
 */
async function whileSeen(account: GoogleAccount, calendar: string, seen: CalendarEvent, done: (now: CalendarEvent) => boolean, tell: string[], work: (etag: string | undefined, now: CalendarEvent) => Promise<Outcome>): Promise<Outcome> {
  const path = eventPath(calendar, seen?.id);
  for (let again = true; ; again = false) {
    const raw = await read(account, path);
    const now = toEvent(raw, calendar, true);
    if (done(now)) return { event: now };
    if (!now.mine) throw new GoogleError("refused", "This event isn’t yours to change.");
    if (!same(now, seen)) return { not: "changed", event: now, text: CHANGED };
    checkTold(guestsOf(now), tell);
    try {
      return await work(typeof raw.etag === "string" ? raw.etag : undefined, now);
    } catch (e) {
      if (!(e instanceof GoogleError) || e.code !== "changed") throw e;
      if (!again) return { not: "changed", event: now, text: CHANGED };
    }
  }
}

export const googleWriter: CalendarWriter = {
  create: (account, calendar, e, tell) =>
    outcome(async () => {
      checkTold(e.guests ?? [], tell);
      const body = {
        id: e.id,
        summary: e.summary,
        ...google(e, e.timeZone),
        ...(e.location && { location: e.location }),
        ...(e.description && { description: e.description }),
        ...(tell.length > 0 && { attendees: tell.map((email) => ({ email })) }),
      };
      try {
        return { event: toEvent(await account.send("POST", `${calendarPath(calendar)}/events?${updates(tell)}`, body), calendar, true) };
      } catch (error) {
        // Asked for before, with no answer that came.
        if (!(error instanceof GoogleError) || error.code !== "exists") throw error;
        return { event: toEvent(await read(account, eventPath(calendar, e.id)), calendar, true) };
      }
    }),

  change: (account, calendar, seen, change, tell) =>
    outcome(() =>
      whileSeen(account, calendar, seen, (now) => has(now, change), tell, async (etag, now) => {
        const { time, ...words } = change;
        // It stays where it was made: a meeting in another zone keeps its clock.
        const body = { ...words, ...(time && google(time, now.allDay ? time.timeZone : (now.timeZone ?? time.timeZone))) };
        return { event: toEvent(await account.send("PATCH", `${eventPath(calendar, now.id)}?${updates(tell)}`, body, etag), calendar, true) };
      }),
    ),

  remove: (account, calendar, seen, tell) =>
    outcome(async () => {
      try {
        return await whileSeen(account, calendar, seen, () => false, tell, async (etag, now) => {
          await account.send("DELETE", `${eventPath(calendar, now.id)}?${updates(tell)}`, undefined, etag);
          return { event: null };
        });
      } catch (e) {
        if (e instanceof GoogleError && (e.code === "gone" || e.code === "not-found")) return { event: null };
        throw e;
      }
    }),

  restore: (account, calendar, id) =>
    outcome(async () => {
      const path = eventPath(calendar, id);
      const raw = await account.get(path);
      checkTold(guestsOf(toEvent(raw, calendar, true)), []);
      if (raw.status !== "cancelled") return { event: toEvent(raw, calendar, true) };
      return { event: toEvent(await account.send("PATCH", `${path}?${updates([])}`, { status: "confirmed" }), calendar, true) };
    }),
};
