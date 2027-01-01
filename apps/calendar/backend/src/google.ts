// Reading Google Calendar through the person's Google account signed in from this file: the sign-in is Alto's apps' one
// Google sign-in (Mail's too), with Calendar's scope and API (GOOGLE_CALENDAR). Below: the account's calendars and their
// events, as Calendar shows them. Changing them is google-writes.ts.
import { cut } from "../../../../packages/protocol/src/cut";
import { GoogleError, type GoogleAccount, type GoogleApp } from "../../../shared/google/account";
import { googleCalendar } from "../../../shared/google/clients";
import { answerRank } from "../../shared/answers";
import { wordsOf, type SavedNotes, type ShownNotes } from "../../shared/words";

/** What Calendar reads of Google. The primary calendar's id is the account's address. */
export const GOOGLE_CALENDAR: GoogleApp = {
  app: "Calendar",
  service: "Google Calendar",
  client: googleCalendar,
  api: "https://www.googleapis.com/calendar/v3",
  whoami: { path: "/calendars/primary", field: "id" },
  notFound: "Google has no such calendar or event.",
};

// ---- Reading events

/** One of the account's calendars. The main one's id is "primary". */
export type CalendarName = { id: string; name: string; /** The account may change its events, as far as Google goes. */ writable?: true };
type Response = "accepted" | "declined" | "tentative" | "none";
type Person = { name?: string; email?: string };
export type Attendee = Person & { response: Response; self?: true; organizer?: true; optional?: true };

/** One event, its words as Google has them: what the page shows of them is made where it is drawn. An all-day one's start and end are dates, its end the day after its last. */
export interface CalendarEvent {
  /** Google's, which an event on two calendars has on both. */
  id: string;
  /** The meeting's own, which every copy of it has, in whichever calendar. */
  uid?: string;
  calendar: string;
  /** Empty where it has none. */
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  /** The zone it was made in. */
  timeZone?: string;
  /** The zone of its end, where that is another: a flight's. */
  endTimeZone?: string;
  location?: string;
  description?: SavedNotes;
  /** Who made it, where that is somebody else than the one whose calendar it is on. */
  organizer?: Person;
  attendees?: Attendee[];
  /** Of a whole series: who is invited to single occurrences of it, and not to the series. A change to the series reaches them too. */
  alsoOn?: Person[];
  /** The person's own answer, on their main calendar. */
  response?: Response;
  /** The video call's address. */
  meeting?: string;
  recurring?: true;
  /** The id of the series it is an occurrence of. */
  series?: string;
  /** Its page in Google Calendar. */
  link?: string;
  /** It is the calendar's own, and of a kind that can be changed here: not an invitation, a birthday, a booking from a mail. */
  mine?: true;
}

export type GoogleEvent = Record<string, any>;
export type DayEvent = Pick<CalendarEvent, "summary" | "start" | "end" | "allDay"> & { free?: true; endTimeUnspecified?: true };
type Lookup<T> =
  | { state: "found"; event: T }
  | { state: "no-id" }
  | { state: "invalid-id" }
  | { state: "missing" }
  | { state: "removed" }
  | { state: "changed" };
type Invite = Lookup<DayEvent & Pick<CalendarEvent, "location" | "response"> & { description?: ShownNotes; who?: string }>;
/** `accounts`: whose calendars were read. The invite and the day may be in another one that isn't signed in here. `ended`: those whose sign-in is over, so nothing of them is in it. */
export type InviteDay = Invite & { events: DayEvent[]; more: boolean; accounts: string[]; ended: string[] };

/** An RFC 3339 time, as Google takes timeMin and timeMax. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** An event id: what Google's look like, nothing that changes the path. */
export const ID = /^[A-Za-z0-9@._+-]{1,1024}$/;
const MAX_EVENTS = 250;

function slot(e: GoogleEvent) {
  return {
    summary: typeof e.summary === "string" ? e.summary : "",
    start: String(e.start?.dateTime ?? e.start?.date ?? ""),
    end: String(e.end?.dateTime ?? e.end?.date ?? ""),
    allDay: !!e.start?.date && !e.start?.dateTime,
  };
}

const details = (e: GoogleEvent) => ({
  ...(typeof e.location === "string" && { location: e.location }),
  ...(typeof e.description === "string" && { description: e.description as SavedNotes }),
});

/** Notes for an invite's card, which has no room for the longest. */
function shown(notes: SavedNotes): ShownNotes {
  const words = wordsOf(notes);
  return words.length > 4000 ? (`${cut(words, 4000)}…\n(The rest is in Google Calendar.)` as ShownNotes) : words;
}

const RESPONSE: Record<string, Response> = { accepted: "accepted", declined: "declined", tentative: "tentative" };
const responseOf = (a: GoogleEvent): Response => RESPONSE[a.responseStatus] ?? "none";
const person = (p: GoogleEvent): Person => ({
  ...(typeof p.displayName === "string" && { name: p.displayName }),
  ...(typeof p.email === "string" && { email: p.email }),
});

/** Kinds of event Google keeps itself: a birthday, where somebody works, what Gmail found in a mail. */
const KEPT_BY_GOOGLE = new Set(["birthday", "workingLocation", "fromGmail"]);

/** `writable`: the calendar's events may be changed by this account. */
export function toEvent(e: GoogleEvent, calendar: string, writable: boolean): CalendarEvent {
  // A room is invited as a guest is.
  const guests = (Array.isArray(e.attendees) ? (e.attendees as GoogleEvent[]) : []).filter((a) => a && !a.resource);
  // Google's `self` is the one whose calendar this is, who on another calendar isn't the person signed in.
  const self = calendar === "primary" ? guests.find((a) => a.self) : undefined;
  const entries: GoogleEvent[] = Array.isArray(e.conferenceData?.entryPoints) ? e.conferenceData.entryPoints : [];
  const meeting = e.hangoutLink ?? entries.find((p) => p?.entryPointType === "video")?.uri;
  return {
    id: String(e.id),
    ...(typeof e.iCalUID === "string" && { uid: e.iCalUID }),
    calendar,
    ...slot(e),
    ...details(e),
    ...(typeof e.start?.timeZone === "string" && { timeZone: e.start.timeZone }),
    ...(typeof e.end?.timeZone === "string" && e.end.timeZone !== e.start?.timeZone && { endTimeZone: e.end.timeZone }),
    ...(e.organizer && !e.organizer.self && { organizer: person(e.organizer) }),
    ...(guests.length > 0 && {
      attendees: guests.map((a) => ({ ...person(a), response: responseOf(a), ...(a === self && { self: true }), ...(a.organizer === true && { organizer: true }), ...(a.optional === true && { optional: true }) })),
    }),
    ...(self && { response: responseOf(self) }),
    ...(typeof meeting === "string" && { meeting }),
    ...((e.recurringEventId || e.recurrence) && { recurring: true }),
    ...(typeof e.recurringEventId === "string" && { series: e.recurringEventId }),
    ...(typeof e.htmlLink === "string" && e.htmlLink.startsWith("https://") && { link: e.htmlLink }),
    ...(writable && (!e.organizer || e.organizer.self === true) && !e.locked && !e.attendeesOmitted && !KEPT_BY_GOOGLE.has(e.eventType) && { mine: true }),
  };
}

const canWrite = (role: unknown) => role === "owner" || role === "writer";

/** The account's calendars, in Google's order, the primary one first. */
export async function listCalendars(google: GoogleAccount): Promise<CalendarName[]> {
  const { items } = await google.get("/users/me/calendarList?maxResults=250");
  if (!Array.isArray(items)) throw new GoogleError("google", "Google's answer had no list of calendars.");
  return (items as GoogleEvent[])
    .filter((c) => c && typeof c.id === "string")
    .sort((a, b) => Number(b.primary === true) - Number(a.primary === true))
    .map((c) => ({ id: c.primary === true ? "primary" : c.id, name: String(c.summaryOverride ?? c.summary ?? c.id), ...(canWrite(c.accessRole) && { writable: true }) }));
}

/** Never let a calendar's id change the Google path. */
export function calendarPath(id: unknown) {
  if (typeof id !== "string" || !id || id.length > 1024 || id === "." || id === "..") throw new GoogleError("invalid", "Name a calendar.");
  return `/calendars/${encodeURIComponent(id)}`;
}

/** A calendar's events between `from` and `to`, in order, recurring ones one by one; `more`: Google has more. */
async function list(google: GoogleAccount, from: unknown, to: unknown, calendar: unknown = "primary") {
  const path = calendarPath(calendar);
  const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: String(MAX_EVENTS) });
  for (const [k, v] of [["timeMin", from], ["timeMax", to]] as const) {
    if (v === undefined) continue;
    if (typeof v !== "string" || v.length > 64 || !TIME.test(v)) throw new GoogleError("invalid", `${k} is a time like 2026-12-13T00:00:00Z.`);
    q.set(k, v);
  }
  const page = await google.get(`${path}/events?${q}`);
  const items = Array.isArray(page.items) ? (page.items as GoogleEvent[]) : [];
  return { items: items.filter((e) => e && e.status !== "cancelled"), more: typeof page.nextPageToken === "string" && !!page.nextPageToken, writable: canWrite(page.accessRole) };
}

// Google calls a deleted copy "cancelled", even for a single occurrence.
function identify(event: GoogleEvent): Lookup<GoogleEvent> {
  if (event.status === "cancelled") return { state: "removed" };
  if (typeof event.id !== "string") throw new GoogleError("google", "Google's answer had no event in it.");
  return { state: "found", event };
}

async function occurrence(google: GoogleAccount, path: string, at: string, allDay: boolean): Promise<Lookup<GoogleEvent>> {
  const originalStart = allDay ? at.slice(0, 10) : at;
  const time = Date.parse(originalStart);
  const matches = (start: GoogleEvent | undefined) => allDay
    ? start?.date === originalStart
    : typeof start?.dateTime === "string" && Date.parse(start.dateTime) === time;
  const instances = async (query: Record<string, string>): Promise<GoogleEvent[]> => {
    const { items } = await google.get(`${path}/instances?${new URLSearchParams(query)}`);
    if (items === undefined) return [];
    if (!Array.isArray(items)) throw new GoogleError("google", "Google's answer had no list of events.");
    return items;
  };

  // Prefer the original slot, even if Google moved or removed it.
  const original = await instances({ originalStart, showDeleted: "true" });
  const match = original.find((e) => matches(e?.originalStartTime));
  if (match) return identify(match);

  // The entry may already give the new start. Google's window tests overlap, so check the start too.
  // A date can start on either side of UTC midnight in the calendar's zone.
  const margin = allDay ? 24 * 60 * 60_000 : 1000;
  const current = await instances({
    timeMin: new Date(time - margin).toISOString(),
    timeMax: new Date(time + margin).toISOString(),
    showDeleted: "false",
  });
  const moved = current.find((e) => e?.status !== "cancelled" && matches(e?.start));
  return moved ? identify(moved) : { state: "changed" };
}

/** Never let an entry's id change the Google path, including when looking up an occurrence. */
async function get(google: GoogleAccount, id: unknown, at?: string): Promise<Lookup<GoogleEvent>> {
  if (id === undefined) return { state: "no-id" };
  if (typeof id !== "string" || !ID.test(id) || id === "." || id === "..") return { state: "invalid-id" };
  const path = `/calendars/primary/events/${encodeURIComponent(id)}`;
  try {
    const result = identify(await google.get(path));
    if (result.state !== "found" || !at || !Array.isArray(result.event.recurrence)) return result;
    return await occurrence(google, path, at, !!result.event.start?.date);
  } catch (e) {
    if (e instanceof GoogleError && e.code === "not-found") return { state: "missing" };
    if (at && e instanceof GoogleError && e.code === "gone") return { state: "removed" };
    throw e;
  }
}

export async function listEvents(google: GoogleAccount, from: unknown, to: unknown, calendar: unknown) {
  const { items, more, writable } = await list(google, from, to, calendar);
  return { events: items.map((e) => toEvent(e, String(calendar), writable)), more };
}

/** What is one meeting on every calendar that has it: its iCal id, and its start, as a series has one id. */
const meetingOf = (e: GoogleEvent) => (typeof e.iCalUID === "string" ? `${e.iCalUID}|${Date.parse(slot(e).start)}` : String(e.id));

const onDay = (e: GoogleEvent): DayEvent => ({
  ...slot(e),
  ...(e.transparency === "transparent" && { free: true }),
  ...(e.endTimeUnspecified === true && { endTimeUnspecified: true }),
});

/** The day over every account, a meeting on several once; `more`: not all of it. Only the surrounding events omit declines. The invite itself still opens. */
export async function listDay(accounts: GoogleAccount[], from: string, to: string, id?: string, invite?: Found) {
  const days = await Promise.allSettled(accounts.map((google) => list(google, from, to)));
  const read = days.flatMap((d) => (d.status === "fulfilled" ? [d.value] : []));
  const failed = days.find((d) => d.status === "rejected");
  if (failed && !read.length) throw failed.reason;
  const answer = (e: GoogleEvent) => {
    const self = Array.isArray(e.attendees) ? e.attendees.find((a: GoogleEvent) => a?.self === true) : undefined;
    return { ...(self && { response: responseOf(self) }) };
  };
  const events: DayEvent[] = [];
  const meetings = new Map<string, GoogleEvent[]>();
  for (const e of read.flatMap((d) => d.items)) meetings.set(meetingOf(e), [...(meetings.get(meetingOf(e)) ?? []), e]);
  for (const [meeting, copies] of meetings) {
    if (meeting === invite?.meeting || copies.some((e) => e.id === id || e.id === invite?.occurrenceId)) continue;
    const going = copies.filter((e) => answer(e).response !== "declined");
    // A no on one account is a no to the meeting (answerRank), but not to one that is the person's own on another.
    const [best] = copies.map(answer).sort((a, b) => answerRank(a) - answerRank(b));
    if (best?.response === "declined" && !going.some((e) => e.organizer?.self === true)) continue;
    // Busy on one of them is busy.
    events.push(onDay(going.find((e) => e.transparency !== "transparent") ?? going[0]!));
  }
  return { events, more: !!failed || read.some((d) => d.more) };
}

/** Which event an invite was found to be. */
type Found = { occurrenceId: string; meeting: string };

/** The invite in the account that has it, on several the one whose answer says most of the person (answerRank). Where none has, what a calendar says became of it goes before one that doesn't know it. */
export async function findInvite(accounts: GoogleAccount[], id: unknown, at: string): Promise<{ invite: Invite; found?: Found }> {
  const looked = await Promise.allSettled(accounts.map((google) => getInvite(google, id, at)));
  const answers = looked.flatMap((l) => (l.status === "fulfilled" ? [l.value] : []));
  const which = (state: Invite["state"]) => answers.find((a) => a.invite.state === state);
  const [best] = answers.flatMap((a) => (a.invite.state === "found" ? [{ a, rank: answerRank(a.invite.event) }] : [])).sort((x, y) => x.rank - y.rank);
  if (best) return best.a;
  // None has it only once every one was asked.
  const failed = looked.find((l) => l.status === "rejected");
  if (failed) throw failed.reason;
  return which("changed") ?? which("removed") ?? answers[0]!;
}

async function getInvite(google: GoogleAccount, id: unknown, at: string): Promise<{ invite: Invite; found?: Found }> {
  const result = await get(google, id, at);
  if (result.state !== "found") return { invite: result };
  const e = result.event;
  const who = e.organizer?.self ? "You" : e.organizer?.displayName || e.organizer?.email;
  const self = Array.isArray(e.attendees) ? e.attendees.find((a: GoogleEvent) => a?.self === true && !a.organizer) : undefined;
  const { description, ...place } = details(e);
  const event = { ...onDay(e), ...place, ...(description && { description: shown(description) }), ...(typeof who === "string" && { who }), ...(self && { response: responseOf(self) }) };
  return { invite: { state: "found", event }, found: { occurrenceId: e.id, meeting: meetingOf(e) } };
}
