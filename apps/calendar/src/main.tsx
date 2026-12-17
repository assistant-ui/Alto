// Calendar's page: today's events and the next two weeks', from this app's LiveWorker (backend/src/index.ts), called straight from this page (../../shared/direct.ts), which
// reads your Google Calendar through its publisher's Google OAuth client or your own; this page never sees a token.
// Sign in with Google is the host's (apps/shared/google/SignIn.tsx: liveWorker.oauth(googleCalendar)), as Mail's is. Read-only. Drawn with appos-ui:
// quiet, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button } from "appos-ui";
import { GoogleSetup, type GoogleWords } from "../../shared/google/SignIn";
import { googleCalendar } from "../../shared/google/clients";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CalendarEvent } from "../backend/src/index";

type Status = { account?: string; viaAccount?: boolean };

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const DAYS = 14;

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
/** The days a read starting now is for, both ends as instants: a time zone change can move either. */
const daysKey = () => `${startOfToday().toISOString()} ${daysAfter(startOfToday(), DAYS).toISOString()}`;
/** Local midnight `days` days after `d`'s: by calendar date, so a day of 23 or 25 hours (a clock change) counts as one. */
const daysAfter = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** A date as written (2026-01-10), at its local midnight. */
const localDate = (key: string) => {
  const [y, m, d] = key.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};

/** The day an event starts on, here: an all-day event's date as written, a timed one's in local time. */
const eventDay = (e: CalendarEvent) => (e.allDay ? e.start.slice(0, 10) : dayKey(new Date(e.start)));
/** The days a list was read for, [from, to): as instants, and as the dates they were here then (a later change of time
 * zone moves the instants' dates, not the days read). */
type Range = { from: number; to: number; first: string; end: string };
const rangeOf = (from: Date, to: Date): Range => ({ from: from.getTime(), to: to.getTime(), first: dayKey(from), end: dayKey(to) });

/** The event overlaps the days read: an all-day one by date (its end date is the day after). */
const within = (e: CalendarEvent, r: Range) =>
  e.allDay ? e.end.slice(0, 10) > r.first && e.start.slice(0, 10) < r.end : new Date(e.end).getTime() > r.from && new Date(e.start).getTime() < r.to;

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

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const date = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** When the event runs: with dates when it crosses midnight (a night shift that ended this morning isn't tonight's), an
 * all-day one through its last day (its end date is the day after). Nothing for a one-day all-day event. */
function span(e: CalendarEvent): string | undefined {
  if (e.allDay) {
    const first = localDate(e.start);
    const last = daysAfter(localDate(e.end), -1);
    return last > first ? `${date(first)} – ${date(last)}` : undefined;
  }
  const [s, end] = [new Date(e.start), new Date(e.end)];
  return dayKey(s) === dayKey(end) ? `${time(e.start)} – ${time(e.end)}` : `${date(s)}, ${time(e.start)} – ${date(end)}, ${time(e.end)}`;
}

/** Puts event `id` read again in the list: called when its read starts, it answers what to do with the read's answer
 * (the event, or null: Google no longer has it, or it was cancelled), and does nothing if the list was read again
 * meanwhile (that list is newer). */
type OnRead = (id: string) => (event: CalendarEvent | null) => void;

/** One event; opened, it reads the event again, whole, and `onRead` puts that in the list in place of the one listed. */
function EventRow({ worker, event, onRead, viaAccount }: { viaAccount: boolean; worker: LiveWorker; event: CalendarEvent; onRead: OnRead }) {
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
      const r = await callDirect<{ event: CalendarEvent | null }>(worker, "event", event.id, viaAccount);
      if (mine !== reading.current) return;
      if (r.event) setFetched(true);
      put(r.event);
    } catch (e) {
      if (mine === reading.current) setProblem(errorText(e));
    }
  };
  return (
    <div className="border-b py-2.5" data-event={event.id}>
      <button type="button" className="flex w-full items-baseline gap-3 text-left" onClick={() => void toggle()}>
        <span className="w-20 shrink-0 text-meta text-muted-foreground">{event.allDay ? "All day" : time(event.start)}</span>
        <span className="min-w-0 flex-1 truncate">{event.summary}</span>
      </button>
      {open && (
        <div className="pt-1.5 pl-23 text-meta text-muted-foreground">
          {span(event) && <p>{span(event)}</p>}
          {event.location && <p>{event.location}</p>}
          {event.description && <p className="whitespace-pre-wrap">{event.description}</p>}
          {problem && <p className="text-destructive">{problem}</p>}
          {event.link && (
            <button type="button" className="underline" onClick={() => void appos.openExternal(event.link!)}>
              Open in Google Calendar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Events({ worker, viaAccount }: { worker: LiveWorker; viaAccount: boolean }) {
  const [events, setEvents] = useState<CalendarEvent[]>();
  /** Google has events past the ones listed (the read stopped at its most, 250). */
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<Problem>();
  /** The days the latest read was for, as instants: past midnight, or in another time zone (either end), it's read
   * again, so Today is today's here. */
  const loadedFor = useRef<string>(undefined);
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
  const load = useCallback(async () => {
    const from = startOfToday();
    const to = daysAfter(from, DAYS);
    loadedFor.current = daysKey();
    const mine = ++reads.current;
    try {
      const body = await callDirect<{ events: CalendarEvent[]; more: boolean }>(worker, "events", from.toISOString(), to.toISOString(), viaAccount);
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
    } catch (e) {
      if (mine !== reads.current) return;
      setProblem(problemOf(e));
    }
  }, [worker]);
  useEffect(() => void load(), [load]);
  // Past local midnight, or in another time zone (checked each minute, and on coming back to the page), the days move on.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === "visible" && loadedFor.current !== daysKey()) void load();
    };
    const timer = setInterval(back, 60_000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("focus", back);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("focus", back);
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
      <div className="py-6" data-problem>
        <p>{problem.text}</p>
        <div className="flex gap-2 pt-3">
          <Button variant={problem.signIn ? "default" : "ghost"} onClick={() => void load()}>
            {problem.signIn ? "Sign in" : "Try again"}
          </Button>
        </div>
      </div>
    );
  if (!events) return <p className="py-6 text-center text-muted-foreground">Reading your calendar…</p>;
  const today = dayKey(startOfToday());
  const byDay = new Map<string, CalendarEvent[]>([[today, []]]);
  for (const e of events) {
    // An event that began before today and runs on (a trip) is today's.
    const key = eventDay(e) < today ? today : eventDay(e);
    byDay.set(key, [...(byDay.get(key) ?? []), e]);
  }
  return (
    <>
      {[...byDay].map(([key, list]) => (
        <section key={key} className="pt-5" data-day={key}>
          <h2 className="pb-1 text-title">{dayTitle(key)}</h2>
          {list.length ? list.map((e) => <EventRow viaAccount={viaAccount} key={e.id} worker={worker} event={e} onRead={onRead} />) : <p className="py-2 text-muted-foreground">Nothing on.</p>}
        </section>
      ))}
      {more ? (
        <p className="pt-4 text-meta text-muted-foreground">Calendar lists the first {events.length} events of the next {DAYS} days. Google Calendar has the rest.</p>
      ) : (
        byDay.size === 1 && <p className="pt-4 text-meta text-muted-foreground">Nothing else in the next {DAYS} days.</p>
      )}
    </>
  );
}

// ---- Signing in: Google Calendar, through the publisher's Google OAuth client or your own

const WORDS: GoogleWords = { app: "Calendar", service: "Google Calendar", api: "Google Calendar API", scope: "calendar.readonly", yours: "your calendar" };

function Accounts({ worker, google, problem, onChange, onDone }: { worker: LiveWorker; google: Status; problem?: string; onChange: () => void; onDone?: () => void }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Calendar</h1>
        {onDone && (
          <Button className="ml-auto" variant="ghost" size="sm" onClick={onDone}>
            Done
          </Button>
        )}
      </header>
      <main className="mx-auto max-w-2xl px-gutter py-4">
        <p>Calendar shows your Google Calendar's events, read-only. It never makes, changes or answers an event.</p>
        <GoogleSetup viaAccount={google.viaAccount} worker={worker} client={googleCalendar} {...(google.account && { account: google.account })} {...(problem && { problem })} words={WORDS} onChange={onChange} />
      </main>
    </div>
  );
}

// ---- The app

function App({ worker }: { worker: LiveWorker }) {
  const [google, setGoogle] = useState<Status>();
  const [problem, setProblem] = useState<Problem>();
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(() => {
    callDirect<Status>(worker, "status").then(
      (s) => {
        setGoogle(s);
        setProblem(undefined);
      },
      (e) => setProblem(problemOf(e)),
    );
  }, [worker]);
  useEffect(() => refresh(), [refresh]);

  if (!google && !problem) return <Message text="Opening…" />;
  // The host wants its sign-in first: nothing on the page works until then.
  if (!google && problem?.signIn) return <Message text={problem.text} action={{ label: "Sign in", run: refresh }} />;
  // A status Google refused (or a refresh failed) still offers Disconnect, Use another and Try again.
  if (!google?.account || settings)
    return <Accounts worker={worker} google={google ?? {}} {...(problem && { problem: problem.text })} onChange={refresh} {...(google?.account && { onDone: () => setSettings(false) })} />;
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Calendar</h1>
        <Button className="ml-auto" variant="ghost" size="sm" onClick={() => setSettings(true)}>
          Account
        </Button>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-8">
        <Events key={google.account} worker={worker} viaAccount={!!google.viaAccount} />
        <p className="pt-6 text-meta text-muted-foreground">{google.account}, read-only.</p>
      </main>
    </div>
  );
}

/** A page of words, with its way on when it's a problem (`action`). */
function Message({ text, action }: { text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Calendar</h1>
      </header>
      <p className="px-gutter py-6 text-center text-muted-foreground">{text}</p>
      {action && (
        <div className="flex justify-center">
          <Button onClick={action.run}>{action.label}</Button>
        </div>
      )}
    </div>
  );
}

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Calendar" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Calendar from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open Calendar from appOS's Home." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) =>
  createRoot(document.getElementById("root")!).render(shown.worker ? <App worker={shown.worker} /> : <Message text={shown.problem ?? ""} action={{ label: "Try again", run: () => location.reload() }} />),
);
