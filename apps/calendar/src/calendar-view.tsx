// The calendar: the events of the Google accounts signed in, in the device's time zone, which the header names. Week (the one it opens on), day
// and agenda; a phone, or a narrow page, has day and agenda.
//
// Swipe the grid sideways, or scroll sideways on a trackpad, for the day or week before or after. Press the date for a
// month to jump to. Keys: T today, J/K or ←/→ next and previous, W/D/A the views, Esc closes the event that is open.
import type { LiveWorker } from "@alto-os/sdk";
import { ArrowLeft01Icon, ArrowRight01Icon, Layers01Icon } from "@hugeicons/core-free-icons";
import { keep, kept } from "alto-ui/kept";
import { Badge, Bar, IconButton, Item, Line, Menu, Notice, ScrollFade, Segments, Tip } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProblemButton } from "../../shared/problem-button";
import type { CalendarEvent, SignedIn } from "../backend/src/index";
import { Agenda } from "./agenda";
import { dayOf, dayStart, deviceZone, endMs, eventKey, JOIN_EARLY_MS, keyAction, startMs, stepAnchor, visibleDays, type CalendarView as View } from "./calendar";
import { DatePicker } from "./date-picker";
import { EventPanel } from "./event-panel";
import { dayLabel, Dot, zoneName } from "./parts";
import { useSwipe } from "./swipe";
import { TimeGrid } from "./time-grid";
import { useCalendar } from "./use-calendar";

const VIEWS: { value: View; label: string; key: string }[] = [
  { value: "week", label: "Week", key: "W" },
  { value: "day", label: "Day", key: "D" },
  { value: "agenda", label: "Agenda", key: "A" },
];

/** The page's width, as it changes (narrow: no week view). */
function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  useLayoutEffect(() => {
    const el = ref.current!;
    setWidth(el.clientWidth);
    const o = new ResizeObserver(() => setWidth(el.clientWidth));
    o.observe(el);
    return () => o.disconnect();
  }, []);
  return [ref, width] as const;
}

/** How often the calendar looks at the clock (the now line moves on its own: TimeGrid's NowLine). */
const LOOK_MS = 30_000;

/**
 * The time the calendar is drawn at. It looks every LOOK_MS and moves only when that changed something it shows: the day
 * turned, or an event shown started or ended (Agenda's past and live marks, the panel's Join from 15 minutes before).
 */
function useCalendarNow(events: { readonly current: readonly CalendarEvent[] }, zone: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => {
      const next = Date.now();
      setNow((was) => {
        const crossed = (at: number) => at > was && at <= next;
        const moved = dayOf(was) !== dayOf(next) || events.current.some((e) => [startMs(e), startMs(e) - JOIN_EARLY_MS, endMs(e)].some(crossed));
        return moved ? next : was;
      });
    }, LOOK_MS);
    return () => clearInterval(t);
  }, [events, zone]);
  return now;
}

const typing = (e: KeyboardEvent) => !!(e.target as Element | null)?.closest?.("input, textarea, select, [contenteditable]");
/** A menu or the month is open over the calendar, and has its own keys. */
const overlaid = () => !!document.querySelector('[role="menu"], [role="dialog"]');

export function CalendarView({ worker, accounts, onAccount }: { worker: LiveWorker; accounts: SignedIn[]; onAccount: () => void }) {
  const zone = deviceZone();
  const shownEvents = useRef<readonly CalendarEvent[]>([]);
  const now = useCalendarNow(shownEvents, zone);
  const today = dayOf(now);
  const [rootRef, width] = useWidth();
  const narrow = width < 640;
  const [picked, setPicked] = useState<View>(() => VIEWS.find((v) => v.value === kept("view"))?.value ?? "week");
  // Narrow: the week becomes the day.
  const view: View = narrow && picked === "week" ? "day" : picked;
  const setView = (v: View) => {
    setPicked(v);
    keep("view", v);
  };
  const [anchor, setAnchor] = useState(today);
  // Left open overnight on today, it is on today still.
  const wasToday = useRef(today);
  useEffect(() => {
    const was = wasToday.current;
    wasToday.current = today;
    setAnchor((a) => (a === was ? today : a));
  }, [today]);
  const days = visibleDays(view, anchor);
  const step = (dir: 1 | -1) => setAnchor((a) => stepAnchor(view, a, dir));

  const cal = useCalendar({ worker, accounts, days, zone });
  shownEvents.current = cal.events;
  const shown = cal.calendars.filter(cal.isShown);
  const hues = new Map(cal.calendars.map((c) => [c.key, c.hue]));
  const [open, setOpen] = useState<string | null>(null);
  const selected = open === null ? undefined : cal.events.find((e) => eventKey(e) === open);
  const opener = useRef<HTMLButtonElement>(null);
  const select = (e: CalendarEvent, button: HTMLButtonElement) => {
    opener.current = button;
    setOpen(eventKey(e));
  };
  useLayoutEffect(() => {
    if (!selected) {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [selected]);
  const close = () => setOpen(null);

  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  onKey.current = (e) => {
    if (e.defaultPrevented || typing(e) || overlaid()) return;
    if (e.key === "Escape") return close();
    const action = keyAction(e, narrow);
    if (!action) return;
    e.preventDefault();
    if (action.kind === "step") step(action.dir);
    else if (action.kind === "today") setAnchor(today);
    else setView(action.view);
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current!(e);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);

  const first = days[0]!;
  const last = days[days.length - 1]!;
  const label = (day: string, o: Intl.DateTimeFormatOptions) => dayLabel(dayStart(day) + 43_200_000, zone, o);
  const title =
    view === "day"
      ? label(first, { weekday: narrow ? "short" : "long", month: "short", day: "numeric", ...(!narrow && { year: "numeric" }) })
      : first.slice(0, 7) === last.slice(0, 7)
        ? label(first, { month: "long", year: "numeric" })
        : `${label(first, { month: "short" })} – ${label(last, { month: "short", year: "numeric" })}`;

  const gridRef = useRef<HTMLDivElement>(null);
  useSwipe(gridRef, step, view !== "agenda");

  const views = narrow ? VIEWS.filter((v) => v.value !== "week") : VIEWS;
  const zoneLabel = zone ? `Times in ${zone.replace(/_/g, " ")} (this device's zone)` : "Times in this device's time zone";
  return (
    <div ref={rootRef} data-range={`${first}/${last}`} className="cal">
      <div className="cal-main">
        <Bar
          left={
            <>
              <h1 className="is-words">
                <DatePicker title={title} zone={zone} today={today} days={days} onPick={setAnchor} />
              </h1>
              <Tip label={zoneLabel}>
                <span className="cal-zone" aria-label={zoneLabel} tabIndex={0}>
                  <Badge>{zoneName(dayStart(first) + 43_200_000, zone) || "Local"}</Badge>
                </span>
              </Tip>
              {cal.loading && <span className="spin" role="status" aria-label="Loading" />}
              {cal.refreshing && (
                <span className="cal-refresh" role="status">
                  <span className="spin" aria-hidden />
                  <span>Updating…</span>
                </span>
              )}
            </>
          }
          right={
            <>
              <div className="pill">
                <Tip label="Today" shortcut="T">
                  <button className="tb" onClick={() => setAnchor(today)}>
                    Today
                  </button>
                </Tip>
                <IconButton icon={ArrowLeft01Icon} label="Previous" shortcut="K or ←" onClick={() => step(-1)} />
                <IconButton icon={ArrowRight01Icon} label="Next" shortcut="J or →" onClick={() => step(1)} />
              </div>
              <div className="cal-switch">
                <Tip label={views.map((v) => `${v.label} (${v.key})`).join(" · ")}>
                  <div>
                    <Segments label="View" value={view} options={views} onChange={setView} />
                  </div>
                </Tip>
                <div className="pill">
                  <Menu label="Calendars" align="end" width={288} trigger={<IconButton icon={Layers01Icon} label="Calendars" />}>
                    {accounts.map(({ address }) => (
                      <div key={address} role="group" aria-label={address}>
                        <div className="menu-label cal-account">{address}</div>
                        {cal.calendars
                          .filter((c) => c.account === address)
                          .map((c) => (
                            <Item key={c.key} checked={cal.isShown(c)} keepOpen media={<Dot hue={c.hue} />} onSelect={() => cal.toggle(c.key, !cal.isShown(c))}>
                              {c.main ? "Main calendar" : c.label}
                            </Item>
                          ))}
                        <Line />
                      </div>
                    ))}
                    <Item onSelect={onAccount}>Google accounts…</Item>
                  </Menu>
                </div>
              </div>
            </>
          }
        />
        {shown.length > 1 && (
          <ScrollFade x data-legend className="cal-legend">
            {shown.map((c) => (
              <Tip key={c.key} label={`Hide ${c.label}${c.main ? "" : ` (${c.account})`}`}>
                <button className="tb" onClick={() => cal.toggle(c.key, false)}>
                  <Dot hue={c.hue} />
                  <span>{c.label}</span>
                </button>
              </Tip>
            ))}
          </ScrollFade>
        )}
        {cal.signedOut.length > 0 && (
          <div className="cal-message">
            <Notice tone="problem" title={`Google’s sign-in for ${cal.signedOut.join(", ")} has ended.`} action={{ label: "Sign in to Google", run: onAccount }} />
          </div>
        )}
        {cal.problem && (
          <div className="cal-message">
            <div className="notice is-problem" role="alert">
              <div className="notice-words">{cal.problem.text}</div>
              <ProblemButton problem={cal.problem} onRetry={cal.refresh} />
            </div>
          </div>
        )}
        {cal.more && <div className="cal-message">Some events aren't shown: there are more than Google hands out at once.</div>}
        <div ref={gridRef} className="cal-content">
          {view === "agenda" ? (
            <Agenda
              days={days}
              zone={zone}
              today={today}
              now={now}
              events={cal.events}
              hues={hues}
              selected={open}
              empty={cal.loading ? "Loading…" : cal.problem || cal.signedOut.length ? "A calendar couldn’t be read." : "Nothing on the calendar for these two weeks."}
              onSelect={select}
            />
          ) : (
            <TimeGrid days={days} zone={zone} today={today} events={cal.events} hues={hues} selected={open} onSelect={select} onBackground={close} />
          )}
        </div>
      </div>
      {selected && (
        <aside aria-label={selected.summary}>
          {/* Close takes the focus for a press alone: a panel that is back after stepping away has no opener. */}
          <EventPanel key={open} event={selected} zone={zone} now={now} calendar={cal.calendars.find((c) => c.key === selected.calendar)} autoFocus={opener.current !== null} onClose={close} />
        </aside>
      )}
    </div>
  );
}
