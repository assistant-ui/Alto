// The calendar's week and day views: a header of days, the all-day row, then 24 hours of grid (scrolling), with the
// current time as a line across today.
import { cn } from "alto-ui/cn";
import { showMarks } from "alto-ui/hidden-marks";
import { useMinute } from "alto-ui/use-minute";
import { Repeat, Video } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CalendarEvent } from "../backend/src/index";
import { allDayLanes, daySegments, dayStart, endMs, eventKey, joinLink, layoutDay, startMs, wallMinutes, type DayKey, type Lane, type Placed } from "./calendar";
import { clock, clockRange, dayLabel, eventTone, hourLabel, hueStyle, titleOf } from "./parts";

const HOUR_PX = 48;
const GRID_PX = HOUR_PX * 24;
const ALL_DAY_LANE = 22;
const ALL_DAY_MAX = 3;
const GUTTER = "w-14";

export function TimeGrid({
  days,
  zone,
  today,
  events,
  hues,
  selected,
  onSelect,
  onBackground,
}: {
  days: DayKey[];
  zone: string;
  today: DayKey;
  events: CalendarEvent[];
  hues: Map<string, number>;
  selected: string | null;
  onSelect: (e: CalendarEvent) => void;
  /** A press on empty grid. */
  onBackground: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [allDayOpen, setAllDayOpen] = useState(false);
  const placed = useMemo(() => days.map((d) => layoutDay(daySegments(events, d, zone))), [events, days.join(), zone]);
  const lanes = useMemo(() => allDayLanes(events, days, zone), [events, days.join(), zone]);
  const laneCount = Math.max(0, ...lanes.map((l) => l.lane + 1));
  const shownLanes = allDayOpen ? laneCount : Math.min(laneCount, ALL_DAY_MAX);

  // Opens at now (an hour and a half above the line) when today's on screen, else at the morning (or the day's first
  // event after 6 AM, if earlier). Going to other days keeps the scroll where it was; coming back to today finds now.
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const showsToday = days.includes(today);
    if (scrolled.current && !showsToday) return;
    scrolled.current = true;
    const firsts = placed.flat().map((p) => p.top);
    const at = showsToday ? wallMinutes(Date.now(), zone) - 90 : Math.min(7.5 * 60, ...firsts.filter((m) => m >= 6 * 60));
    el.scrollTop = (Math.max(0, at) / 60) * HOUR_PX;
    // Only when the days change, not as events arrive.
  }, [days.join()]);

  const todayAt = days.indexOf(today);

  return (
    <div className="flex h-full min-h-0 flex-col select-none">
      {/* Days, then the all-day row: they stay as the hours scroll. */}
      <div className="flex shrink-0 border-b border-border">
        <div className={cn(GUTTER, "shrink-0")} />
        {days.map((d) => {
          const ms = dayStart(d, zone) + 12 * 3_600_000;
          const isToday = d === today;
          return (
            <div key={d} className="flex min-w-0 flex-1 items-baseline gap-1.5 border-l border-border px-2 pt-1.5 pb-1 first:border-l-0 md:first:border-l">
              <span className={cn("text-xs font-medium tracking-wide text-muted-foreground uppercase", isToday && "text-primary")}>{dayLabel(ms, zone, { weekday: "short" })}</span>
              <span
                className={cn(
                  "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-15 font-semibold tabular-nums",
                  isToday && "bg-primary text-primary-foreground",
                )}
              >
                {dayLabel(ms, zone, { day: "numeric" })}
              </span>
              {days.length === 1 && <span className="truncate text-xs text-muted-foreground">{dayLabel(ms, zone, { month: "long", year: "numeric" })}</span>}
            </div>
          );
        })}
      </div>
      <AllDayRow
        days={days}
        zone={zone}
        lanes={lanes}
        shown={shownLanes}
        total={laneCount}
        open={allDayOpen}
        onOpen={setAllDayOpen}
        hues={hues}
        selected={selected}
        onSelect={onSelect}
      />
      <div ref={scrollRef} data-grid-scroll className="relative min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain">
        <div className="flex" style={{ height: GRID_PX }}>
          <div className={cn(GUTTER, "relative shrink-0")}>
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <div key={h} style={{ top: h * HOUR_PX - 7 }} className="absolute right-2 text-11 text-muted-foreground tabular-nums">
                {hourLabel(h)}
              </div>
            ))}
          </div>
          <div data-grid className="relative flex min-w-0 flex-1" onClick={(e) => e.target === e.currentTarget && onBackground()}>
            {/* Hour lines (and fainter half hours) under everything. */}
            <div className="pointer-events-none absolute inset-0">
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} style={{ top: h * HOUR_PX }} className="absolute inset-x-0 border-t border-border first:border-t-0" />
              ))}
              {Array.from({ length: 24 }, (_, h) => (
                <div key={`h${h}`} style={{ top: h * HOUR_PX + HOUR_PX / 2 }} className="absolute inset-x-0 border-t border-dashed border-border/50" />
              ))}
            </div>
            {days.map((d, i) => (
              <div key={d} className={cn("pointer-events-none relative min-w-0 flex-1 border-l border-border first:border-l-0 md:first:border-l", d === today && "bg-primary/[0.025]")}>
                {placed[i]!.map((p) => (
                  <Block
                    key={eventKey(p.event)}
                    p={p}
                    zone={zone}
                    hue={hues.get(p.event.calendar)}
                    selected={selected === eventKey(p.event)}
                    onOpen={onSelect}
                  />
                ))}
              </div>
            ))}
            {todayAt >= 0 && <NowLine zone={zone} left={`${(todayAt / days.length) * 100}%`} width={`${100 / days.length}%`} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Block({ p, zone, hue, selected, onOpen }: { p: Placed; zone: string; hue: number | undefined; selected: boolean; onOpen: (e: CalendarEvent) => void }) {
  const e = p.event;
  const height = ((p.shownBottom - p.top) / 60) * HOUR_PX;
  const roomy = height >= 38;
  const s = startMs(e, zone);
  const range = clockRange(s, endMs(e, zone), zone);
  return (
    <button
      type="button"
      data-event={e.id}
      aria-label={`${titleOf(e)}, ${range}`}
      onClick={() => onOpen(e)}
      style={{
        ...hueStyle(hue),
        top: (p.top / 60) * HOUR_PX + 1,
        height: height - 2,
        left: `calc(${(p.column / p.columns) * 100}% + 2px)`,
        width: `calc(${(p.span / p.columns) * 100}% - ${p.column + p.span < p.columns ? 3 : 6}px)`,
      }}
      className={cn(
        "pointer-events-auto absolute @container flex overflow-hidden rounded-md px-1.5 text-left text-xs leading-tight outline-none",
        roomy ? "flex-col py-1" : "items-center gap-1 py-0",
        eventTone(e),
        p.startsBefore && "rounded-t-none",
        p.endsAfter && "rounded-b-none",
        selected && "z-10 shadow-lg ring-2 ring-[oklch(0.62_0.16_var(--h))] dark:ring-[oklch(0.7_0.14_var(--h))]",
        "focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      <div className={cn("flex min-w-0 items-center gap-1 font-medium", roomy && "w-full")}>
        <span className="truncate">{titleOf(e)}</span>
        {/* A narrow block (events side by side) keeps its room for the title: no marks, and a short one no time. */}
        {e.recurring && roomy && <Repeat className="size-3 shrink-0 opacity-60 @max-[7.5rem]:hidden" />}
        {joinLink(e) && roomy && <Video className="ml-auto size-3 shrink-0 opacity-70 @max-[7.5rem]:hidden" />}
      </div>
      <div className={cn("max-w-full truncate opacity-80", !roomy && "shrink-0 @max-[7.5rem]:hidden")}>{roomy ? range : clock(s, zone)}</div>
      {roomy && height >= 64 && e.location && <div className="max-w-full truncate opacity-70">{showMarks(e.location)}</div>}
    </button>
  );
}

function AllDayRow({
  days,
  zone,
  lanes,
  shown,
  total,
  open,
  onOpen,
  hues,
  selected,
  onSelect,
}: {
  days: DayKey[];
  zone: string;
  lanes: Lane[];
  shown: number;
  total: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  hues: Map<string, number>;
  selected: string | null;
  onSelect: (e: CalendarEvent) => void;
}) {
  const hidden = lanes.filter((l) => l.lane >= shown);
  const rows = Math.max(shown, 1) + (hidden.length ? 1 : 0);
  return (
    <div className="flex shrink-0 border-b border-border">
      <div className={cn(GUTTER, "flex shrink-0 items-start justify-end pt-1 pr-2 text-11 text-muted-foreground")}>
        {total > ALL_DAY_MAX ? (
          <button className="hover:text-foreground" onClick={() => onOpen(!open)}>
            {open ? "Less" : "All day"}
          </button>
        ) : (
          "All day"
        )}
      </div>
      <div className="relative min-w-0 flex-1" style={{ height: rows * ALL_DAY_LANE + 6 }}>
        <div className="absolute inset-0 flex">
          {days.map((d) => (
            <div key={d} className="min-w-0 flex-1 border-l border-border first:border-l-0 md:first:border-l" />
          ))}
        </div>
        {lanes
          .filter((l) => l.lane < shown)
          .map((l) => (
            <button
              key={eventKey(l.event)}
              data-event={l.event.id}
              onClick={() => onSelect(l.event)}
              style={{ ...hueStyle(hues.get(l.event.calendar)), top: 3 + l.lane * ALL_DAY_LANE, height: ALL_DAY_LANE - 3, left: `calc(${(l.first / days.length) * 100}% + 2px)`, width: `calc(${(l.span / days.length) * 100}% - 5px)` }}
              className={cn(
                "absolute flex items-center truncate rounded-md px-1.5 text-left text-xs font-medium outline-none",
                eventTone(l.event),
                l.startsBefore && "rounded-l-none",
                l.endsAfter && "rounded-r-none",
                selected === eventKey(l.event) && "ring-2 ring-[oklch(0.62_0.16_var(--h))]",
              )}
            >
              <span className="truncate">{titleOf(l.event)}</span>
            </button>
          ))}
        {hidden.length > 0 &&
          days.map((d, i) => {
            const n = hidden.filter((l) => l.first <= i && l.first + l.span > i).length;
            return n ? (
              <button
                key={d}
                onClick={() => onOpen(true)}
                style={{ top: 3 + shown * ALL_DAY_LANE, left: `calc(${(i / days.length) * 100}% + 4px)` }}
                className="absolute text-11 font-medium text-muted-foreground hover:text-foreground"
              >
                +{n} more
              </button>
            ) : null;
          })}
      </div>
    </div>
  );
}

/** The now line across today's column, on its own clock, so the grid around it draws only when what it shows changes. */
function NowLine({ zone, left, width }: { zone: string; left: string; width: string }) {
  useMinute();
  const top = (wallMinutes(Date.now(), zone) / 60) * HOUR_PX;
  return (
    <div aria-hidden style={{ top, left, width }} className="pointer-events-none absolute z-30 -translate-y-1/2">
      <div className="relative h-0.5 bg-rose-500">
        <div className="absolute -top-[5px] -left-[5px] size-3 rounded-full bg-rose-500 ring-2 ring-background" />
      </div>
    </div>
  );
}
