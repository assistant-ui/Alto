// Calendar's page: today's events and the next two weeks', from this app's LiveWorker, called straight from this page, which
// reads your Google Calendar through its publisher's Google OAuth client or your own; this page never sees a token.
// Sign in with Google is the host's (liveWorker.oauth(googleCalendar)), as Mail's is. Read-only.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine, Fold } from "alto-ui/kit";
import { errorText } from "alto-ui/error-text";
import { onPageBack } from "alto-ui/on-page-away";
import { GoogleBar, openGoogleApp } from "../../shared/google/sign-in";
import { googleCalendar } from "../../shared/google/clients";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CalendarEvent } from "../backend/src/index";
import { date, dayKey, daysAfter, localDate, startOfToday, time } from "./dates";
import { InviteDetails } from "./invite-details";

type Status = { account?: string };

const DAYS = 14;

/** The days a read starting now is for, both ends as instants: a time zone change can move either. */
const daysKey = () => `${startOfToday().toISOString()} ${daysAfter(startOfToday(), DAYS).toISOString()}`;

/** The day an event starts on, here: an all-day event's date as written, a timed one's in local time. */
const eventDay = (e: CalendarEvent) => (e.allDay ? e.start.slice(0, 10) : dayKey(new Date(e.start)));
/** The days a list was read for, [from, to): as instants, and as the dates they were here then (a later change of time
 * zone moves the instants' dates, not the days read). */
type Range = { from: number; to: number; first: string; end: string };
const rangeOf = (from: Date, to: Date): Range => ({ from: from.getTime(), to: to.getTime(), first: dayKey(from), end: dayKey(to) });

/** The event overlaps the days read: an all-day one by date (its end date is the day after). */
const within = (e: CalendarEvent, r: Range) =>
  e.allDay ? e.end.slice(0, 10) > r.first && e.start.slice(0, 10) < r.end : new Date(e.end).getTime() > r.from && new Date(e.start).getTime() < r.to;

/** A row's time. A timed event that began before `today`, the list's Today, says until when it runs: its start time
 * would read as today's. */
function rowTime(e: CalendarEvent, today: string): string {
  if (e.allDay) return "All day";
  if (eventDay(e) >= today) return time(e.start);
  const end = new Date(e.end);
  return `Until ${dayKey(end) === today ? time(e.end) : date(end)}`;
}

/** The events that overlap the days read, in the order they're shown: by the day they start on here, then by time. One
 * rule for a list read and an event read again, so opening an event moves nothing else (an all-day event's dates are its
 * calendar's, which Google may count in another time zone than this one). */
function tidy(list: CalendarEvent[], r: Range): CalendarEvent[] {
  const at = (e: CalendarEvent) => `${eventDay(e)} ${e.allDay ? "" : new Date(e.start).toISOString()}`;
  return list.filter((e) => within(e, r)).sort((a, b) => (at(a) < at(b) ? -1 : at(a) > at(b) ? 1 : 0));
}

function dayTitle(key: string): string {
  const today = startOfToday();
  const tomorrow = daysAfter(today, 1);
  if (key === dayKey(today)) return "Today";
  if (key === dayKey(tomorrow)) return "Tomorrow";
  return localDate(key).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

/** Puts event `id` read again in the list: called when its read starts, it answers what to do with the read's answer
 * (the event, or null: Google no longer has it, or it was cancelled), and does nothing if the list was read again
 * meanwhile (that list is newer). */
type OnRead = (id: string) => (event: CalendarEvent | null) => void;

/** One event; opened, it reads the event again, whole, and `onRead` puts that in the list in place of the one listed. */
function EventRow({ worker, event, today, onRead }: { worker: LiveWorker; event: CalendarEvent; today: string; onRead: OnRead }) {
  const [open, setOpen] = useState(false);
  const [fetched, setFetched] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The latest read: an earlier one answering late (opened, closed, opened again) is dropped, not shown over it. */
  const reading = useRef(0);
  const toggle = async () => {
    setOpen(!open);
    // Read once; a failed read is tried again on the next open.
    if (open || fetched) return;
    setProblem(undefined);
    const mine = ++reading.current;
    const put = onRead(event.id);
    try {
      const r = await callDirect<{ event: CalendarEvent | null }>(worker, "event", event.id);
      if (mine !== reading.current) return;
      if (r.event) setFetched(true);
      put(r.event);
    } catch (e) {
      if (mine === reading.current) setProblem(errorText(e));
    }
  };
  return (
    <div data-event={event.id}>
      <button type="button" className="calendar-event" aria-expanded={open} onClick={() => void toggle()}>
        <span>{rowTime(event, today)}</span>
        <span>{showMarks(event.summary)}</span>
      </button>
      <Fold open={open}>
        {(open || fetched || problem) && (
          <div className="calendar-details">
            <InviteDetails titled event={event}>
              {problem && <ErrorLine>{problem}</ErrorLine>}
            </InviteDetails>
            {event.link && (
              <button type="button" className="tb" onClick={() => void alto.openExternal(event.link!).catch(() => {})}>
                Open in Google Calendar
              </button>
            )}
          </div>
        )}
      </Fold>
    </div>
  );
}

function Events({ worker }: { worker: LiveWorker }) {
  const [events, setEvents] = useState<CalendarEvent[]>();
  /** Google has events past the ones listed (the read stopped at its most, 250). */
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  /** Why the list shown couldn't be read again on coming back. */
  const [stale, setStale] = useState<string>();
  /** The days the latest read was for, as instants: past midnight, or in another time zone (either end), it's read
   * again, so Today is today's here. */
  const loadedFor = useRef<string>(undefined);
  /** When the latest read began. */
  const readAt = useRef(0);
  /** The latest read of the list, and the one shown: an earlier read answering late (Try again twice) is dropped. */
  const reads = useRef(0);
  const shown = useRef(0);
  /** The days the shown list was read for: an event read again that moved out of them leaves the list. */
  const range = useRef<Range>(undefined);
  /** Events read again, by id, with the list read that was the latest when each read began: one that began after a list
   * read began is newer than that list, and stays over it when it answers later. */
  const reread = useRef(new Map<string, { asked: number; event: CalendarEvent | null }>());
  /** Each event's latest read again, by id: one that answers after a later one began is dropped. */
  const latest = useRef(new Map<string, number>());
  const opened = useRef(0);
  /** `quiet`: nobody asked, so a failure leaves today's list, saying why, unless it takes a sign-in to Alto. */
  const load = useCallback(async (quiet?: boolean) => {
    const from = startOfToday();
    const to = daysAfter(from, DAYS);
    loadedFor.current = daysKey();
    readAt.current = Date.now();
    const mine = ++reads.current;
    try {
      const body = await callDirect<{ events: CalendarEvent[]; more: boolean }>(worker, "events", from.toISOString(), to.toISOString());
      if (mine !== reads.current) return;
      shown.current = mine;
      range.current = rangeOf(from, to);
      for (const [id, r] of reread.current) if (r.asked < mine) reread.current.delete(id);
      const list = body.events.flatMap((e) => {
        const again = reread.current.get(e.id);
        return !again ? [e] : again.event ? [again.event] : [];
      });
      // An event read again since this list's read began is newer than the list, even one the list doesn't have (it
      // moved into the days read).
      const listed = new Set(list.map((e) => e.id));
      for (const [id, again] of reread.current) if (again.event && !listed.has(id)) list.push(again.event);
      setEvents(tidy(list, range.current));
      setMore(body.more);
      setProblem(undefined);
      setStale(undefined);
    } catch (e) {
      if (mine !== reads.current) return;
      const failed = problemOf(e);
      if (quiet && !failed.signIn && range.current?.first === dayKey(from)) {
        setStale(failed.text);
        // An error screen already up stands in place of the list, so it says the new failure.
        return setProblem((was) => was && failed);
      }
      setProblem(failed);
    }
  }, [worker]);
  useEffect(() => void load(), [load]);
  // Past local midnight, or in another time zone (checked each minute, and on coming back to the page), the days move on.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible" && loadedFor.current !== daysKey()) void load();
    };
    const timer = setInterval(back, 60_000);
    // Events are made, moved and cancelled elsewhere: coming back reads them again, at most every 10 seconds.
    const stop = onPageBack(() => {
      if (loadedFor.current !== daysKey()) back();
      else if (Date.now() - readAt.current >= 10_000) void load(true);
    });
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [load]);
  /** An event read again: in place of the listed one, at its own time (it may have moved, even out of the days listed,
   * or be gone). Not if the list shown began its read after the event's did: that list is newer. */
  const onRead = useCallback<OnRead>((id) => {
    const asked = reads.current;
    // The event's latest read wins, even across its row (a row that moves to another day is a new one).
    const seq = ++opened.current;
    latest.current.set(id, seq);
    return (event) => {
      if (latest.current.get(id) !== seq || asked < shown.current || !range.current) return;
      reread.current.set(id, { asked, event });
      const r = range.current;
      // In the listed one's place, or added: it may have moved into the days read since the list was.
      setEvents((list) => list && tidy([...list.filter((e) => e.id !== id), ...(event ? [event] : [])], r));
    };
  }, []);
  if (problem)
    return (
      <div data-problem>
        <ErrorLine>{problem.text}</ErrorLine>
        <button className="muted-btn" onClick={() => void load()}>{problem.signIn ? "Sign in" : "Try again"}</button>
      </div>
    );
  if (!events) return <div className="spin" role="status" aria-label="Reading your calendar" />;
  // The list's own Today: past midnight, it stays the day it was read for until it's read again.
  const today = range.current!.first;
  const byDay = new Map<string, CalendarEvent[]>([[today, []]]);
  for (const e of events) {
    // An event that began before today and runs on (a trip) is today's.
    const key = eventDay(e) < today ? today : eventDay(e);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }
  return (
    <>
      {stale && <ErrorLine>Couldn’t update this list. {stale}</ErrorLine>}
      {[...byDay].map(([key, list]) => (
        <section key={key} data-day={key}>
          <h2>{dayTitle(key)}</h2>
          {list.length ? (
            <div className="card">
              {list.map((e) => <EventRow key={e.id} worker={worker} event={e} today={today} onRead={onRead} />)}
            </div>
          ) : <p>Nothing on.</p>}
        </section>
      ))}
      {more ? (
        <p><AppName /> lists the first {events.length} events of the next {DAYS} days. Google Calendar has the rest.</p>
      ) : (
        byDay.size === 1 && <p>Nothing else in the next {DAYS} days.</p>
      )}
    </>
  );
}

// ---- Signing in: Google Calendar, through the publisher's Google OAuth client or your own

void openGoogleApp<Status>({
  client: googleCalendar,
  words: { app: "Calendar", service: "Google Calendar", api: "Google Calendar API", scope: "calendar.readonly", yours: "your calendar" },
  description: <><AppName /> shows your primary Google Calendar's events, read-only. It never creates, edits or RSVPs to events.</>,
  account: (status) => status.account || undefined,
  content: (worker, { account }, onSettings) => account ? (
    <>
      <div className="calendar-scroll">
        <main className="calendar-list">
          <Events worker={worker} />
          <p>{account}, primary calendar, read-only.</p>
        </main>
      </div>
      <GoogleBar action={{ label: "Account", run: onSettings }} />
    </>
  ) : null,
}).then((app) => createRoot(document.getElementById("root")!).render(app));
