// Google Calendar, read-only (calendar.readonly), through the person's Google account signed in from this file: the
// sign-in is Alto's apps' one Google sign-in (Mail's too), with Calendar's scope and API
// (GOOGLE_CALENDAR). Below: the primary calendar's events, as Calendar shows them.
import { cut } from "../../../../packages/protocol/src/cut";
import { GoogleError, type GoogleAccount, type GoogleApp } from "../../../shared/google/account";
import { googleCalendar } from "../../../shared/google/clients";
import { wordsOf } from "./words";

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

/** One event, as the page shows it. */
export interface CalendarEvent {
  id: string;
  summary: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  link?: string;
}

type GoogleEvent = Record<string, any>;
export type DayEvent = Pick<CalendarEvent, "summary" | "start" | "end" | "allDay"> & { free?: true; endTimeUnspecified?: true };
type Lookup<T> =
  | { state: "found"; event: T }
  | { state: "no-id" }
  | { state: "invalid-id" }
  | { state: "missing" }
  | { state: "removed" }
  | { state: "changed" };
type Invite = Lookup<DayEvent & Pick<CalendarEvent, "location" | "description"> & { who?: string }>;
export type InviteDay = Invite & { events: DayEvent[]; more: boolean };

/** An RFC 3339 time, as Google takes timeMin and timeMax. */
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
/** An event id: what Google's look like, nothing that changes the path. */
const ID = /^[A-Za-z0-9@._+-]{1,1024}$/;
const MAX_EVENTS = 250;

function slot(e: GoogleEvent) {
  return {
    summary: typeof e.summary === "string" ? e.summary : "(No title)",
    start: String(e.start?.dateTime ?? e.start?.date ?? ""),
    end: String(e.end?.dateTime ?? e.end?.date ?? ""),
    allDay: !!e.start?.date && !e.start?.dateTime,
  };
}

function details(e: GoogleEvent) {
  const description = typeof e.description === "string" ? wordsOf(e.description) : "";
  return {
    ...(typeof e.location === "string" && { location: e.location }),
    ...(description && { description: description.length > 4000 ? `${cut(description, 4000)}…\n(The rest is in Google Calendar.)` : description }),
  };
}

function toEvent(e: GoogleEvent): CalendarEvent {
  return {
    id: String(e.id),
    ...slot(e),
    ...details(e),
    ...(typeof e.htmlLink === "string" && e.htmlLink.startsWith("https://") && { link: e.htmlLink }),
  };
}

/** The primary calendar's events between `from` and `to`, in order, recurring ones one by one; `more`: Google has more. */
async function list(google: GoogleAccount, from: unknown, to: unknown) {
  const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: String(MAX_EVENTS) });
  for (const [k, v] of [["timeMin", from], ["timeMax", to]] as const) {
    if (v === undefined) continue;
    if (typeof v !== "string" || v.length > 64 || !TIME.test(v)) throw new GoogleError("invalid", `${k} is a time like 2026-12-13T00:00:00Z.`);
    q.set(k, v);
  }
  const page = await google.get(`/calendars/primary/events?${q}`);
  const items = Array.isArray(page.items) ? (page.items as GoogleEvent[]) : [];
  return { items: items.filter((e) => e && e.status !== "cancelled"), more: typeof page.nextPageToken === "string" && !!page.nextPageToken };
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

export async function listEvents(google: GoogleAccount, from: unknown, to: unknown) {
  const { items, more } = await list(google, from, to);
  return { events: items.map(toEvent), more };
}

export async function getEvent(google: GoogleAccount, id: unknown) {
  if (typeof id !== "string" || !ID.test(id)) throw new GoogleError("invalid", "Name an event.");
  const result = await get(google, id);
  return result.state === "found" ? toEvent(result.event) : null;
}

const onDay = (e: GoogleEvent): DayEvent => ({
  ...slot(e),
  ...(e.transparency === "transparent" && { free: true }),
  ...(e.endTimeUnspecified === true && { endTimeUnspecified: true }),
});

/** Only the surrounding events omit declines. The invite itself still opens. */
export async function listDay(google: GoogleAccount, from: string, to: string, id?: string, occurrenceId?: string) {
  const { items, more } = await list(google, from, to);
  const declined = (e: GoogleEvent) => Array.isArray(e.attendees) && e.attendees.some((a) => a?.self === true && a.responseStatus === "declined");
  return { events: items.filter((e) => e.id !== id && e.id !== occurrenceId && !declined(e)).map(onDay), more };
}

export async function getInvite(google: GoogleAccount, id: unknown, at: string): Promise<Invite & { occurrenceId?: string }> {
  const result = await get(google, id, at);
  if (result.state !== "found") return result;
  const e = result.event;
  const who = e.organizer?.self ? "You" : e.organizer?.displayName || e.organizer?.email;
  const event = { ...onDay(e), ...details(e), ...(typeof who === "string" && { who }) };
  return { state: "found", event, occurrenceId: e.id };
}
