// Changing Google Calendar (calendar.events), for an account whose person allowed it (accounts.ts, writer): how each change
// of writes.ts is asked of Google. Google is given the version just read (its etag), so what changes between the two
// requests is never written over.
import { GoogleError, type GoogleAccount } from "../../../shared/google/account";
import { calendarPath, ID, toEvent, type CalendarEvent, type GoogleEvent } from "./google";
import { movedSeries } from "./series";
import { checkTold, guestsOf, has, isAs, organizerOf, same, type CalendarWriter, type Change, type Outcome, type Time } from "./writes";

function eventPath(calendar: string, id: unknown) {
  if (typeof id !== "string" || !ID.test(id) || id === "." || id === "..") throw new GoogleError("invalid", "Name an event.");
  return `${calendarPath(calendar)}/events/${encodeURIComponent(id)}`;
}

/** As Google takes a time. What the other form would have is emptied, for an event that had it. */
const google = (t: Time, timeZone: string | undefined, endTimeZone: string | undefined) => {
  const one = (value: string, timeZone: string | undefined) => (t.allDay ? { date: value, dateTime: null, timeZone: null } : { dateTime: value, date: null, ...(timeZone && { timeZone }) });
  return { start: one(t.start, timeZone), end: one(t.end, endTimeZone ?? timeZone) };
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

const MOST_PAGES = 10;
const NOT_WHOLE = "Google didn’t name everybody on this series, so it can’t be changed as a whole here. Change it in Google Calendar.";

/**
 * An event as it is to be changed. Of a series of the person's own, with the guests of every occurrence that was changed by
 * itself: Google keeps those as events of their own, under the iCal id of the series. Nothing is done to one they can't all
 * be read of.
 */
async function whole(account: GoogleAccount, calendar: string, raw: GoogleEvent): Promise<CalendarEvent> {
  const event = toEvent(raw, calendar, true);
  if (!Array.isArray(raw.recurrence) || !event.mine) return event;
  const notWhole = () => new GoogleError("refused", NOT_WHOLE);
  if (!event.uid) throw notWhole();
  const also = new Map<string, { name?: string; email: string }>();
  let listed = false;
  let page: string | undefined;
  for (let n = 0; n === 0 || page; n++) {
    if (n === MOST_PAGES) throw notWhole();
    const answer = await account.get(`${calendarPath(calendar)}/events?${new URLSearchParams({ iCalUID: event.uid, maxResults: "250", ...(page && { pageToken: page }) })}`);
    if (!Array.isArray(answer.items)) throw notWhole();
    for (const e of answer.items as GoogleEvent[]) {
      if (e.id === raw.id) listed = true;
      if (e.recurringEventId !== raw.id || e.status === "cancelled") continue;
      if (e.attendeesOmitted) throw notWhole();
      for (const a of toEvent(e, calendar, true).attendees ?? []) if (a.email && !a.self && !a.organizer) also.set(a.email.toLowerCase(), { ...(a.name && { name: a.name }), email: a.email });
    }
    page = typeof answer.nextPageToken === "string" && answer.nextPageToken ? answer.nextPageToken : undefined;
  }
  // A list without the series itself is none of it.
  if (!listed) throw notWhole();
  for (const guest of guestsOf(event)) also.delete(guest);
  return also.size ? { ...event, alsoOn: [...also.values()] } : event;
}

/** What may be done to an event, and who hears of it. */
type Rule = { may: (now: CalendarEvent) => boolean; hears: (now: CalendarEvent) => string[] };
const OWN: Rule = { may: (now) => !!now.mine, hears: guestsOf };
const INVITED: Rule = { may: (now) => !!now.organizer && !!now.response, hears: organizerOf };
/** An invitation that is declined goes unheard. */
const OFF: Rule = { may: (now) => !!now.mine || (!!now.organizer && now.response === "declined"), hears: (now) => (now.mine ? guestsOf(now) : []) };

/**
 * Does `work` to an event that is still what was seen. An answer of a guest's between the reading and the writing makes
 * Google refuse once: then both are done again.
 */
async function whileSeen(account: GoogleAccount, calendar: string, seen: CalendarEvent, { may, hears }: Rule, done: (now: CalendarEvent) => boolean, tell: string[], work: (etag: string | undefined, now: CalendarEvent, raw: GoogleEvent) => Promise<Outcome>): Promise<Outcome> {
  const path = eventPath(calendar, seen?.id);
  for (let again = true; ; again = false) {
    const raw = await read(account, path);
    const now = await whole(account, calendar, raw);
    if (done(now)) return { event: now };
    if (!may(now)) throw new GoogleError("refused", "This event isn’t yours to change.");
    if (!same(now, seen)) return { not: "changed", event: now, text: CHANGED };
    checkTold(hears(now), tell);
    try {
      return await work(typeof raw.etag === "string" ? raw.etag : undefined, now, raw);
    } catch (e) {
      if (!(e instanceof GoogleError) || e.code !== "changed") throw e;
      if (!again) return { not: "changed", event: now, text: CHANGED };
    }
  }
}

export const googleWriter: CalendarWriter = {
  create: (account, calendar, e, tell, before) =>
    outcome(async () => {
      checkTold(e.guests ?? [], tell);
      const body = {
        id: e.id,
        summary: e.summary,
        ...google(e, e.timeZone, e.endTimeZone),
        ...(e.location && { location: e.location }),
        ...(e.description && { description: e.description }),
        ...(tell.length > 0 && { attendees: tell.map((email) => ({ email })) }),
      };
      try {
        return { event: toEvent(await account.send("POST", `${calendarPath(calendar)}/events?${updates(tell)}`, body), calendar, true) };
      } catch (error) {
        // Asked for before, with no answer that came.
        if (!(error instanceof GoogleError) || error.code !== "exists") throw error;
        const path = eventPath(calendar, e.id);
        const raw = await read(account, path);
        const now = toEvent(raw, calendar, true);
        const plain = !!now.mine && !raw.recurrence;
        if (plain && isAs(now, e)) return { event: now };
        if (!plain || !before.some((asked) => isAs(now, asked))) return { not: "changed", event: now, text: "This event was saved before, and changed since. Close this form and change it in the calendar." };
        const gone = guestsOf(now).filter((guest) => !tell.includes(guest));
        if (gone.length) throw new GoogleError("refused", `This event was saved before, and ${gone.join(", ")} invited to it. Close this form and change it in the calendar.`);
        const had = (Array.isArray(raw.attendees) ? raw.attendees : []) as GoogleEvent[];
        const attendees = [...had, ...tell.filter((guest) => !guestsOf(now).includes(guest)).map((email) => ({ email }))];
        const { id: _, ...rest } = body;
        const changed = { ...rest, location: e.location ?? "", description: e.description ?? "", ...(attendees.length > 0 && { attendees }) };
        return { event: toEvent(await account.send("PATCH", `${path}?${updates(tell)}`, changed, typeof raw.etag === "string" ? raw.etag : undefined), calendar, true) };
      }
    }),

  change: (account, calendar, seen, change, tell) =>
    outcome(async () => {
      const { move, ...rest } = change;
      const rules = (raw: GoogleEvent): string[] => (Array.isArray(raw.recurrence) ? raw.recurrence : []);
      /** The same change, a series' move as times of its first. */
      const moved = move && movedSeries(seen, move);
      const wanted: Omit<Change, "move"> = moved ? { ...rest, time: moved.time } : rest;
      return whileSeen(account, calendar, seen, OWN, (now) => has(now, wanted), tell, async (etag, now, raw) => {
        const { time, ...words } = wanted;
        const recurrence = moved?.rule?.(rules(raw));
        // It stays where it was made: a meeting in another zone keeps its clock, and a flight both of its.
        const zones = now.allDay || !now.timeZone ? time : now;
        const body = { ...words, ...(recurrence && { recurrence }), ...(time && google(time, zones?.timeZone, zones?.endTimeZone)) };
        return { event: toEvent(await account.send("PATCH", `${eventPath(calendar, now.id)}?${updates(tell)}`, body, etag), calendar, true) };
      });
    }),

  event: (account, calendar, id) => outcome(async () => ({ event: await whole(account, calendar, await read(account, eventPath(calendar, id))) })),

  answer: (account, calendar, seen, answer, off, tell) =>
    outcome(() => {
      const takeOff = async (path: string, answered: CalendarEvent): Promise<Outcome> => {
        if (!off) return { event: answered };
        // The answer is out. Where it can't be taken off, it stays there, declined.
        return account.send("DELETE", `${path}?${updates([])}`).then(() => ({ event: null }), () => ({ event: answered }));
      };
      return whileSeen(account, calendar, seen, INVITED, (now) => !off && now.response === answer, tell, async (etag, now, raw) => {
        const path = eventPath(calendar, now.id);
        if (now.response === answer) return takeOff(path, now);
        // The person's own entry alone: so the others stay as they are, those Google left out of its list too.
        const body = { attendeesOmitted: true, attendees: (raw.attendees as GoogleEvent[]).filter((a) => a.self).map((a) => ({ ...a, responseStatus: answer })) };
        return takeOff(path, toEvent(await account.send("PATCH", `${path}?${updates(tell)}`, body, etag), calendar, true));
      });
    }),

  remove: (account, calendar, seen, tell) =>
    outcome(async () => {
      try {
        return await whileSeen(account, calendar, seen, OFF, () => false, tell, async (etag, now) => {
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
      const was = toEvent(raw, calendar, true);
      if (was.mine) checkTold(guestsOf(was), []);
      if (raw.status !== "cancelled") return { event: toEvent(raw, calendar, true) };
      return { event: toEvent(await account.send("PATCH", `${path}?${updates([])}`, { status: "confirmed" }), calendar, true) };
    }),
};
