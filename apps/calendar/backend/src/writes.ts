// Changing calendars, whoever keeps them: what the page asks for, what it is told became of it, and the two rules every
// change is held to (CalendarWriter; Google's is google-writes.ts).
//
// - An event is changed only while it is what the person saw (`seen`): if it was changed elsewhere meanwhile, nothing is done
//   and the page gets it as it is now. A change that is there already counts as made, so asking twice does it once. Both are
//   told by the words as saved, to the letter.
// - Whoever hears of a change is who the person said yes to (`tell`, their addresses): a change others would hear of goes
//   only with exactly those, and one with an empty `tell` goes only where nobody is invited.
import { GoogleError, type GoogleAccount } from "../../../shared/google/account";
import type { CalendarEvent } from "./google";
import type { SavedNotes } from "../../shared/words";

/** Dates where `allDay`, the end the day after the last; else instants. */
export type Time = { start: string; end: string; allDay: boolean };
/** Where a time is, for its clock. `endTimeZone`: its end, where that is in another. */
type Zones = { timeZone?: string; endTimeZone?: string };
/** `id`: of the page's own making, so that one asked for twice is made once. */
export type NewEvent = Time & Zones & { id: string; summary: string; location?: string; description?: SavedNotes; guests?: string[] };
/** What of an event becomes what. The zones of `time`: for an all-day one that gets a time. `move`: for a whole series, how one occurrence of it moves, and all of them with it. */
export type Change = { summary?: string; location?: string; description?: SavedNotes; time?: Time & Zones; move?: { from: Time; to: Time } };
export type Answer = "accepted" | "tentative" | "declined";

/** `event`: as it is now, or null where it is gone. `not`: why nothing was done, in words for the person in `text`. */
export type Outcome = { event: CalendarEvent | null } | { not: "changed"; event: CalendarEvent; text: string } | { not: "gone" | "refused" | "unclear" | "read-only"; text: string };

export interface CalendarWriter {
  /**
   * Makes an event. One with its id may be there, from an asking whose answer never came (`before`: each of those). Is it
   * still as one of them asked, it becomes what is asked for now, with the guests said yes to; changed since, or with somebody
   * invited who no longer is, it stays, which is said.
   */
  create(account: GoogleAccount, calendar: string, event: NewEvent, tell: string[], before: NewEvent[]): Promise<Outcome>;
  change(account: GoogleAccount, calendar: string, seen: CalendarEvent, change: Change, tell: string[]): Promise<Outcome>;
  /** An event as it is now: a whole series, say, by its own id, with everybody on any of it (`alsoOn`). */
  event(account: GoogleAccount, calendar: string, id: string): Promise<Outcome>;
  /** Answers an invitation, which its organizer hears of (`tell`), and with `off` takes it off the calendar too. */
  answer(account: GoogleAccount, calendar: string, seen: CalendarEvent, answer: Answer, off: boolean, tell: string[]): Promise<Outcome>;
  /** Takes an event off. An invitation only once it is declined, which its organizer knows then. */
  remove(account: GoogleAccount, calendar: string, seen: CalendarEvent, tell: string[]): Promise<Outcome>;
  /** Brings back one that was taken off, where nobody hears of it. */
  restore(account: GoogleAccount, calendar: string, id: string): Promise<Outcome>;
}

const at = (value: string) => Date.parse(value);
/** Google may leave out what is empty. */
const sameWords = (a: string | undefined, b: string | undefined) => (a ?? "") === (b ?? "");
const sameNotes = (a: SavedNotes | undefined, b: SavedNotes | undefined) => sameWords(a, b);

/** The people invited, but for the one whose calendar it is: to a whole series, those on single occurrences of it too. */
export const guestsOf = (e: Pick<CalendarEvent, "attendees" | "alsoOn">) => [...new Set([...(e.attendees ?? []).filter((a) => !a.self && !a.organizer), ...(e.alsoOn ?? [])].flatMap((a) => (a.email ? [a.email.toLowerCase()] : [])))];
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set([...a, ...b]).size === new Set(a).size;

const sameTime = (a: Time, b: Time) => a.allDay === b.allDay && at(a.start) === at(b.start) && at(a.end) === at(b.end);

/** Who an answer goes to. */
export const organizerOf = (e: CalendarEvent) => (e.organizer?.email ? [e.organizer.email.toLowerCase()] : []);

/** Whether an event still is what was seen of it: an answer that came in meanwhile changes nothing of what is asked. Whom else an invitation went to is its organizer's. */
export const same = (now: CalendarEvent, seen: CalendarEvent) =>
  now.summary === seen.summary && sameTime(now, seen) && sameWords(now.location, seen.location) && sameNotes(now.description, seen.description) && (!!now.organizer || sameSet(guestsOf(now), guestsOf(seen)));

/** Whether an event is already what the change makes of it. */
export const has = (now: CalendarEvent, c: Change) =>
  (c.summary === undefined || now.summary === c.summary) &&
  (c.location === undefined || sameWords(now.location, c.location)) &&
  (c.description === undefined || sameNotes(now.description, c.description)) &&
  (!c.time || sameTime(now, c.time));

/** Whether an event is what was asked for of a new one. */
export const isAs = (now: CalendarEvent, e: NewEvent) =>
  now.summary === e.summary && sameTime(now, e) && sameWords(now.location, e.location) && sameNotes(now.description, e.description) && sameSet(guestsOf(now), e.guests ?? []);

/** Who hears of it is who the person said yes to, or it stops here. */
export function checkTold(guests: string[], tell: string[]) {
  if (!sameSet(guests, tell)) throw new GoogleError("invalid", "The guests aren’t the ones you were asked about. Open the event and try again.");
}

// ---- What the page sends, checked

const text = (value: unknown, most: number) => typeof value === "string" && value.length <= most;
const optional = (value: unknown, most: number) => value === undefined || text(value, most);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;
const MOST_GUESTS = 200;

function checkTime(t: Time & Zones) {
  const form = t?.allDay === true ? DATE : INSTANT;
  if (!t || typeof t.allDay !== "boolean" || !text(t.start, 32) || !text(t.end, 32) || !form.test(t.start) || !form.test(t.end) || !Number.isFinite(at(t.start)) || !Number.isFinite(at(t.end)) || !optional(t.timeZone, 64) || !optional(t.endTimeZone, 64)) {
    throw new GoogleError("invalid", "Give the event a start and an end.");
  }
  if (t.allDay ? at(t.end) <= at(t.start) : at(t.end) < at(t.start)) throw new GoogleError("invalid", "An event ends after it starts.");
}

/** More than Google takes: what it had once, an undo brings back whatever its length, and Google says what is too long. */
const MOST_WORDS = 65_536;
const checkWords = (e: { summary?: unknown; location?: unknown; description?: unknown }) => {
  if (!optional(e?.summary, MOST_WORDS) || !optional(e?.location, MOST_WORDS) || !optional(e?.description, MOST_WORDS)) throw new GoogleError("invalid", "The title, the place or the notes are too long.");
};

/** Addresses, in small letters, each once. */
export function addresses(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MOST_GUESTS || !value.every((v) => text(v, 320) && ADDRESS.test(v))) throw new GoogleError("invalid", "Guests are email addresses.");
  return [...new Set((value as string[]).map((v) => v.toLowerCase()))];
}

export function checkNew(e: NewEvent): NewEvent {
  checkWords(e);
  checkTime(e);
  // What Google takes of ids that aren't its own.
  if (typeof e.id !== "string" || !/^[a-v0-9]{16,64}$/.test(e.id) || typeof e.summary !== "string") throw new GoogleError("invalid", "This isn’t an event.");
  return { ...e, guests: addresses(e.guests ?? []) };
}

export function checkBefore(value: unknown): NewEvent[] {
  if (!Array.isArray(value) || value.length > 50) throw new GoogleError("invalid", "This isn’t an event.");
  return value.map(checkNew);
}

export function checkChange(c: Change): Change {
  checkWords(c);
  if (c.time !== undefined) checkTime(c.time);
  if (c.move !== undefined) {
    checkTime(c.move?.from);
    checkTime(c.move.to);
  }
  const { summary, location, description, time, move } = c;
  // These and nothing else the page may have sent: the rest is never asked of a provider.
  return { ...(summary !== undefined && { summary }), ...(location !== undefined && { location }), ...(description !== undefined && { description }), ...(time && !move && { time }), ...(move && { move }) };
}

export function checkAnswer(value: unknown): Answer {
  if (value !== "accepted" && value !== "tentative" && value !== "declined") throw new GoogleError("invalid", "An answer is yes, maybe or no.");
  return value;
}
