// Calendar's page: today's events and the next two weeks', from this app's LiveWorker (backend/src/index.ts), which
// reads your Google Calendar through its publisher's Google OAuth client or your own; this page never sees a token.
// Sign in with Google goes through appOS Relay (GoogleSignIn below), as Mail's does. Read-only. Drawn with appos-ui:
// quiet, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button, Input } from "appos-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CalendarEvent, GoogleStatus } from "../backend/src/index";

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
function EventRow({ worker, event, onRead }: { worker: LiveWorker; event: CalendarEvent; onRead: OnRead }) {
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
      const r = await worker.call<{ event: CalendarEvent | null }>("event", event.id);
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

function Events({ worker }: { worker: LiveWorker }) {
  const [events, setEvents] = useState<CalendarEvent[]>();
  /** Google has events past the ones listed (the read stopped at its most, 250). */
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState<string>();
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
      const body = await worker.call<{ events: CalendarEvent[]; more: boolean }>("events", from.toISOString(), to.toISOString());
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
      setProblem(errorText(e));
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
        <p>{problem}</p>
        <div className="flex gap-2 pt-3">
          <Button variant="ghost" onClick={() => void load()}>
            Try again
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
          {list.length ? list.map((e) => <EventRow key={e.id} worker={worker} event={e} onRead={onRead} />) : <p className="py-2 text-muted-foreground">Nothing on.</p>}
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

// ---- Signing in: Google Calendar, through the publisher's Google OAuth client or your own (as Mail's page)

/**
 * Set while the tab is away at the relay: back here, the claim frame shows even if the shell dropped `dbcr=ok`. It holds
 * when the tab left, and counts for 10 minutes, the relay's own limit for a sign-in: one abandoned at Google is over.
 */
const AWAY = "calendar:signin-relay";
const AWAY_MS = 10 * 60_000;
const awayNow = () => {
  const at = Number(stored.get());
  return Number.isFinite(at) && at > 0 && Date.now() - at <= AWAY_MS;
};
const stored = {
  get: () => {
    try {
      return localStorage.getItem(AWAY);
    } catch {
      return null;
    }
  },
  set: (v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(AWAY);
      else localStorage.setItem(AWAY, v);
    } catch {
      // Without storage the return is told only by `dbcr` in the address.
    }
  },
};

/** How the relay sent the tab back, by the shell (dbcr=ok or dbcr_error in this page's address), read once. */
const returned = appos.relay.returned();
const returnedError = returned && "error" in returned ? returned.error : undefined;

/**
 * Sign in with Google through Calendar's DBCR relay (appos.relay), the one way, for the publisher's client and the person's own:
 *   1. The file makes the sign-in (googleStart: its PKCE secret and claim state stay there) before the tap, so the tap
 *      goes straight to appOS, which names the relay and takes the tab there. One Continue there, then Google.
 *   2. Google comes back to the relay, which keeps the code in its own cookie and sends the tab back here, by appOS,
 *      saying only whether it worked.
 *   3. This page frames the relay's claim page. Its Complete sign-in asks for storage access and hands the code to this
 *      origin only, with the file's state; the file redeems it (googleFinish) with its secret.
 */
function GoogleSignIn({ worker, relay, onChange }: { worker: LiveWorker; relay: string; onChange: () => void }) {
  const [round, setRound] = useState(0);
  const [claiming, setClaiming] = useState(() => (returned ? !returnedError : awayNow()));
  const [note, setNote] = useState(() =>
    returnedError === "access_denied" ? "Google sign-in was cancelled." : returnedError === "expired" ? "That sign-in ran out. Try again." : returnedError ? "Google sign-in didn't finish. Try again." : undefined,
  );
  useEffect(() => {
    // A failed return, or a flag past its time, is over: nothing is held, so nothing to claim.
    if (returnedError || !awayNow()) stored.set(null);
  }, []);
  const again = () => {
    stored.set(null);
    setClaiming(false);
    setNote(undefined);
    setRound((r) => r + 1);
  };
  return claiming ? (
    <ClaimFrame key={round} worker={worker} relay={relay} onChange={onChange} onAgain={again} />
  ) : (
    <RelayStart key={round} worker={worker} relay={relay} note={note} />
  );
}

type Start = { relay: string; authorize: string; claimState: string };

function RelayStart({ worker, relay, note: initial }: { worker: LiveWorker; relay: string; note?: string }) {
  const [start, setStart] = useState<Start>();
  const [note, setNote] = useState(initial);
  useEffect(() => {
    let live = true;
    worker.call<Start>("googleStart", relay).then(
      (s) => live && setStart(s),
      (e) => live && setNote(errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, relay]);
  return (
    <div className="flex flex-col gap-2 pt-2">
      <Button
        variant="secondary"
        className="self-start"
        disabled={!start}
        onClick={() => {
          if (!start) return;
          stored.set(String(Date.now()));
          appos.relay.start(start.relay, { authorize: start.authorize, claimState: start.claimState }).catch((e) => {
            stored.set(null);
            setNote(e instanceof CloudError && e.code === "declined" ? undefined : errorText(e));
          });
        }}
      >
        Sign in with Google
      </Button>
      {note && <p className="text-meta text-muted-foreground">{note}</p>}
    </div>
  );
}

function ClaimFrame({ worker, relay, onChange, onAgain }: { worker: LiveWorker; relay: string; onChange: () => void; onAgain: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [note, setNote] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const fail = (text: string) => {
      stored.set(null);
      if (!live) return;
      setNote(text);
      setFailed(true);
    };
    appos.relay.claim(relay, frame.current!).then(
      async ({ claim_state, authorize_hash, result }) => {
        if (live) setNote("Signing in…");
        try {
          await worker.call("googleFinish", { code: result.code, state: claim_state, authorize_hash });
          stored.set(null);
          onChange();
        } catch (e) {
          fail(errorText(e));
        }
      },
      (e) => fail(e instanceof CloudError && e.code === "none" ? "No sign-in was waiting: start again." : e instanceof CloudError && e.code === "wrong_origin" ? "That sign-in was for another app." : errorText(e)),
    );
    return () => {
      live = false;
    };
  }, [worker, relay, onChange]);
  return (
    <div className="flex flex-col gap-2 pt-2">
      <iframe ref={frame} title="Complete sign-in" className="block h-12 w-full border-0" />
      {note && <p className={`text-meta ${failed ? "text-destructive" : "text-muted-foreground"}`}>{note}</p>}
      <Button variant={failed ? "secondary" : "ghost"} size="sm" className="self-start" onClick={onAgain}>
        Start over
      </Button>
    </div>
  );
}

function GoogleSetup({ worker, google, onChange }: { worker: LiveWorker; google?: GoogleStatus; onChange: () => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState<string>();
  const run = (work: () => Promise<unknown>) =>
    void work().then(
      () => setProblem(undefined),
      (e) => setProblem(errorText(e)),
    );
  // Calendar's own relay, named from its DID: where the person's own client (or a publisher's that registered no other) signs in.
  const [ownRelay, setOwnRelay] = useState<string>();
  useEffect(() => {
    let live = true;
    appos.relay.url().then(
      (u) => live && setOwnRelay(u),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  const relay = google?.relay ?? ownRelay;
  const redirectUri = google?.redirectUri ?? (ownRelay && `${ownRelay}/callback`);

  if (google?.noVault) return <p className="py-3">This copy of Calendar has no vault key from its publisher, so it can't keep a Google sign-in here.</p>;
  const publisher = !!google?.client?.publisher;
  if (google?.account)
    return (
      <div className="flex items-center gap-2 py-3">
        <p className="flex-1">
          Reading {google.account} (Google Calendar, read-only){publisher ? "" : ", with your own OAuth client"}.
        </p>
        <Button variant="ghost" size="sm" onClick={() => run(() => worker.call("googleDisconnect").then(onChange))}>
          Disconnect
        </Button>
      </div>
    );
  return (
    <div className="space-y-4 py-3">
      {!publisher && (
        <section>
          <h3 className="font-medium">1. Your own Google OAuth client</h3>
          <p className="text-meta text-muted-foreground">
            Calendar reads Google Calendar with an OAuth client from your own Google Cloud project, so your events go from Google to this file and nowhere else. In Google Cloud: turn on the Google Calendar API, set up the consent screen
            (External, Testing, yourself as a test user), then Credentials → Create OAuth client ID → Web application, with this authorized redirect URI: <code className="break-all">{redirectUri ?? "(this copy of Calendar isn't on an origin appOS vouches for)"}</code>. Calendar asks only for calendar.readonly. The secret is kept sealed in this file.
          </p>
          {google?.client ? (
            <p className="pt-2 text-meta">
              Client {google.client.id.slice(0, 18)}… is set.{" "}
              <button type="button" className="underline underline-offset-2" onClick={() => run(() => worker.call("googleDisconnect").then(onChange))}>
                Use another
              </button>
            </p>
          ) : (
            <form
              className="flex flex-col gap-2 pt-2"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => worker.call("googleClient", id, secret).then(onChange));
              }}
            >
              <Input aria-label="Client ID" placeholder="Client ID (…apps.googleusercontent.com)" value={id} onChange={(e) => setId(e.target.value)} />
              <Input aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
              <Button type="submit" variant="secondary" disabled={!id.trim() || !secret.trim()}>
                Save client
              </Button>
            </form>
          )}
        </section>
      )}
      {google?.client && relay && (
        <section>
          <h3 className="font-medium">{publisher ? "Sign in to Google" : "2. Sign in to Google"}</h3>
          <p className="text-meta text-muted-foreground">Calendar asks only to read your calendar. This tab goes to Calendar's relay and Google, and comes back here; then one tap finishes it.</p>
          <GoogleSignIn worker={worker} relay={relay} onChange={onChange} />
        </section>
      )}
      {problem && <p className="text-meta text-destructive">{problem}</p>}
    </div>
  );
}

function Accounts({ worker, google, onChange, onDone }: { worker: LiveWorker; google?: GoogleStatus; onChange: () => void; onDone?: () => void }) {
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
        <GoogleSetup worker={worker} google={google} onChange={onChange} />
      </main>
    </div>
  );
}

// ---- The app

function App({ worker }: { worker: LiveWorker }) {
  const [google, setGoogle] = useState<GoogleStatus>();
  const [problem, setProblem] = useState<string>();
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(() => {
    worker.call<{ google: GoogleStatus }>("status").then(
      (s) => {
        setGoogle(s.google);
        setProblem(undefined);
      },
      (e) => setProblem(errorText(e)),
    );
  }, [worker]);
  useEffect(() => refresh(), [refresh]);

  if (!google) return <Message text={problem ?? "Opening…"} />;
  if (!google.account || settings) return <Accounts worker={worker} google={google} onChange={refresh} {...(google.account && { onDone: () => setSettings(false) })} />;
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Calendar</h1>
        <Button className="ml-auto" variant="ghost" size="sm" onClick={() => setSettings(true)}>
          Account
        </Button>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-8">
        <Events worker={worker} />
        <p className="pt-6 text-meta text-muted-foreground">{google.account}, read-only.</p>
      </main>
    </div>
  );
}

function Message({ text }: { text: string }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Calendar</h1>
      </header>
      <p className="py-6 text-center text-muted-foreground">{text}</p>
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

void start().then((shown) => createRoot(document.getElementById("root")!).render(shown.worker ? <App worker={shown.worker} /> : <Message text={shown.problem ?? ""} />));
