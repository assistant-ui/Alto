// The calendar: the events of the Google accounts signed in, in the device's time zone, which the header names. Week (the one it opens on), day
// and agenda; a phone, or a narrow page, has day and agenda.
//
// Swipe the grid sideways, or scroll sideways on a trackpad, for the day or week before or after. Press the date for a
// month to jump to. Keys: T today, J/K or ←/→ next and previous, W/D/A the views, Esc closes the event that is open.
import type { LiveWorker } from "@alto-os/sdk";
import {
  Button,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "alto-ui";
import { cn } from "alto-ui/cn";
import { keep, kept } from "alto-ui/kept";
import "alto-ui/kit/mark-space";
import { ChevronLeft, ChevronRight, Layers, Loader2 } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CalendarEvent, SignedIn } from "../backend/src/index";
import { Agenda } from "./agenda";
import { dayOf, dayStart, deviceZone, endMs, eventKey, JOIN_EARLY_MS, keyAction, startMs, stepAnchor, visibleDays, type CalendarView as View } from "./calendar";
import { DatePicker } from "./date-picker";
import { EventPanel } from "./event-panel";
import { dayLabel, Dot, zoneName } from "./parts";
import { useSwipe } from "./swipe";
import { TimeGrid } from "./time-grid";
import { useCalendar } from "./use-calendar";

const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "week", label: "Week", key: "W" },
  { id: "day", label: "Day", key: "D" },
  { id: "agenda", label: "Agenda", key: "A" },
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
  const [picked, setPicked] = useState<View>(() => VIEWS.find((v) => v.id === kept("view"))?.id ?? "week");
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
  const select = (e: CalendarEvent) => setOpen(eventKey(e));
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

  // The view switch and the calendars menu: in the header, or on a phone under it, over the legend.
  const switcher = (
    <>
      <div className="ml-1 flex gap-0.5 rounded-lg bg-muted p-0.5" role="tablist" aria-label="View">
        {VIEWS.filter((v) => !narrow || v.id !== "week").map((v) => (
          <Tooltip key={v.id}>
            <TooltipTrigger asChild>
              <button
                role="tab"
                aria-selected={view === v.id}
                onClick={() => setView(v.id)}
                className={cn("h-6 rounded-md px-2 text-xs font-medium transition-colors", view === v.id ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground")}
              >
                {v.label}
              </button>
            </TooltipTrigger>
            <TooltipContent>{v.key}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label="Calendars" className="text-muted-foreground">
                <Layers />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>Calendars</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end" className="w-72">
          {accounts.map(({ address }) => (
            <Fragment key={address}>
              <DropdownMenuLabel className="truncate text-xs font-medium text-muted-foreground">{address}</DropdownMenuLabel>
              {cal.calendars
                .filter((c) => c.account === address)
                .map((c) => (
                  <DropdownMenuCheckboxItem key={c.key} checked={cal.isShown(c)} onCheckedChange={(on) => cal.toggle(c.key, on)} onSelect={(e) => e.preventDefault()}>
                    <Dot hue={c.hue} />
                    <span className="truncate">{c.main ? "Main calendar" : c.label}</span>
                  </DropdownMenuCheckboxItem>
                ))}
              <DropdownMenuSeparator />
            </Fragment>
          ))}
          <DropdownMenuItem onSelect={onAccount}>Google accounts…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );

  return (
    <TooltipProvider>
      <div ref={rootRef} data-range={`${first}/${last}`} className="@container flex h-full min-h-0 bg-background text-base text-foreground">
        <div className={cn("flex min-w-0 flex-1 flex-col overflow-hidden", selected && "@max-3xl:hidden")}>
          <header className="flex h-12 shrink-0 items-center gap-1.5 px-3 ps-[calc(0.75rem+var(--mark-space,0px))]">
            <h1 className="mr-1 flex min-w-0 items-center text-15 font-semibold tracking-tight">
              <DatePicker title={title} zone={zone} today={today} days={days} onPick={setAnchor} />
            </h1>
            <span
              title={
                zone
                  ? `Times in ${zone.replace(/_/g, " ")} (this device's zone)`
                  : "Times in this device's time zone"
              }
              className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-11 font-medium text-muted-foreground tabular-nums"
            >
              {zoneName(dayStart(first) + 43_200_000, zone) || "Local"}
            </span>
            {cal.loading && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-label="Loading" />}
            {cal.refreshing && (
              <span className="flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground" role="status">
                <span className="size-1.5 animate-pulse rounded-full bg-muted-foreground/50" aria-hidden />
                <span className="@max-xl:sr-only">Updating…</span>
              </span>
            )}
            <div className="ml-auto flex items-center gap-1">
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button variant="outline" size="sm" onClick={() => setAnchor(today)}>
                    Today
                  </Button>
                </TooltipTrigger>
                <TooltipContent>
                  Today <span className="ml-1 text-muted-foreground">T</span>
                </TooltipContent>
              </Tooltip>
              <Button variant="ghost" size="icon-sm" aria-label="Previous" title="Previous (K or ←)" onClick={() => step(-1)}>
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Next" title="Next (J or →)" onClick={() => step(1)}>
                <ChevronRight />
              </Button>
              {!narrow && switcher}
            </div>
          </header>
          {/* The legend, when there's more than one calendar: which color is which, on one line that scrolls if it must. */}
          {(narrow || shown.length > 1) && (
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-2 text-xs text-muted-foreground">
              {narrow && <div className="-ml-1 flex w-full items-center gap-1 [&>[role=tablist]]:ml-0">{switcher}</div>}
              {shown.length > 1 && (
                <div data-legend className="flex min-w-0 flex-1 flex-nowrap items-center gap-x-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
                  {shown.map((c) => (
                    <button key={c.key} onClick={() => cal.toggle(c.key, false)} title={`Hide ${c.label}${c.main ? "" : ` (${c.account})`}`} className="flex shrink-0 items-center gap-1 hover:text-foreground">
                      <Dot hue={c.hue} className="size-2" />
                      <span className="max-w-32 truncate">{c.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {cal.signedOut.length > 0 && (
            <div role="alert" className="mx-3 mb-2 flex items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 break-words">Google’s sign-in for {cal.signedOut.join(", ")} has ended.</span>
              <Button variant="outline" size="sm" onClick={onAccount}>
                Sign in to Google
              </Button>
            </div>
          )}
          {cal.problem && (
            <div role="alert" className="mx-3 mb-2 flex items-center gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <span className="min-w-0 flex-1 break-words">{cal.problem.text}</span>
              <Button variant="outline" size="sm" onClick={cal.refresh}>
                {cal.problem.signIn ? "Sign in" : "Try again"}
              </Button>
            </div>
          )}
          {cal.more && <div className="mx-3 mb-2 text-xs text-muted-foreground">Some events aren't shown: there are more than Google hands out at once.</div>}
          <div ref={gridRef} className="min-h-0 flex-1 touch-pan-y overscroll-x-none">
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
          <aside aria-label={selected.summary} className="min-w-0 flex-1 border-border bg-background @3xl:w-[380px] @3xl:flex-none @3xl:shrink-0 @3xl:border-l @5xl:w-[420px]">
            <EventPanel key={open} event={selected} zone={zone} now={now} calendar={cal.calendars.find((c) => c.key === selected.calendar)} onClose={close} />
          </aside>
        )}
      </div>
    </TooltipProvider>
  );
}
