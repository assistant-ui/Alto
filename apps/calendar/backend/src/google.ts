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
export type DayEvent = Pick<CalendarEvent, "summary" | "start" | "end" | "allDay"> & { free?: true };
export type InviteDay = {
  event: (DayEvent & Pick<CalendarEvent, "location" | "description"> & { who?: string }) | null;
  events: DayEvent[];
  more: boolean;
};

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

/** A cancelled event is missing, as in the list. Never let an id change the Google path. */
async function get(google: GoogleAccount, id: string): Promise<GoogleEvent | null> {
  if (id === "." || id === "..") return null;
  let event;
  try {
    event = await google.get(`/calendars/primary/events/${encodeURIComponent(id)}`);
  } catch (e) {
    if (e instanceof GoogleError && e.code === "not-found") return null;
    throw e;
  }
  if (event.status === "cancelled") return null;
  if (typeof event.id !== "string") throw new GoogleError("google", "Google's answer had no event in it.");
  return event;
}

export async function listEvents(google: GoogleAccount, from: unknown, to: unknown) {
  const { items, more } = await list(google, from, to);
  return { events: items.map(toEvent), more };
}

export async function getEvent(google: GoogleAccount, id: unknown) {
  if (typeof id !== "string" || !ID.test(id)) throw new GoogleError("invalid", "Name an event.");
  const event = await get(google, id);
  return event && toEvent(event);
}

const onDay = (e: GoogleEvent): DayEvent => ({ ...slot(e), ...(e.transparency === "transparent" && { free: true }) });

/** Only the surrounding events omit declines. The invite itself still opens. */
export async function listDay(google: GoogleAccount, from: string, to: string, id?: string) {
  const { items, more } = await list(google, from, to);
  const declined = (e: GoogleEvent) => Array.isArray(e.attendees) && e.attendees.some((a) => a?.self === true && a.responseStatus === "declined");
  return { events: items.filter((e) => e.id !== id && !declined(e)).map(onDay), more };
}

export async function getInvite(google: GoogleAccount, id: string): Promise<InviteDay["event"]> {
  // An entry may carry another calendar's id.
  if (typeof id !== "string" || !ID.test(id)) return null;
  const e = await get(google, id);
  if (!e) return null;
  const who = e.organizer?.self ? "You" : e.organizer?.displayName || e.organizer?.email;
  return { ...onDay(e), ...details(e), ...(typeof who === "string" && { who }) };
}
