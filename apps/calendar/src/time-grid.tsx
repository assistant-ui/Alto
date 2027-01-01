// The calendar's week and day views: a header of days, the all-day row, then 24 hours of grid (scrolling), with the
// current time as a line across today.
import { RepeatIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { cx, Icon } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CalendarEvent } from "../backend/src/index";
import { allDayLanes, daySegments, dayStart, endMs, eventKey, joinLink, layoutDay, startMs, wallMinutes, type DayKey, type Lane, type Placed } from "./calendar";
import { clock, clockRange, dayLabel, hourLabel, hueStyle, titleOf } from "./parts";

const HOUR_PX = 48;
const GRID_PX = HOUR_PX * 24;
const ALL_DAY_LANE = 22;
const ALL_DAY_MAX = 3;
type SelectEvent = (event: CalendarEvent, button: HTMLButtonElement) => void;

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
  onSelect: SelectEvent;
  /** A press on empty grid. */
  onBackground: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [allDayOpen, setAllDayOpen] = useState(false);
  const placed = useMemo(() => days.map((d) => layoutDay(daySegments(events, d))), [events, days.join(), zone]);
  const lanes = useMemo(() => allDayLanes(events, days), [events, days.join(), zone]);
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
    const at = showsToday ? wallMinutes(Date.now()) - 90 : Math.min(7.5 * 60, ...firsts.filter((m) => m >= 6 * 60));
    el.scrollTop = (Math.max(0, at) / 60) * HOUR_PX;
    // Only when the days change, not as events arrive.
  }, [days.join()]);

  const todayAt = days.indexOf(today);

  return (
    <div className={cx("cal-grid", days.length > 1 && "is-week")}>
      {/* Days, then the all-day row: they stay as the hours scroll. */}
      <div className="cal-row">
        <div className="cal-gutter" />
        {days.map((d) => {
          const ms = dayStart(d) + 12 * 3_600_000;
          const isToday = d === today;
          return (
            <div key={d} className="cal-day" aria-current={isToday ? "date" : undefined}>
              <span>{dayLabel(ms, zone, { weekday: "short" })}</span>
              <span>{dayLabel(ms, zone, { day: "numeric" })}</span>
              {days.length === 1 && <span>{dayLabel(ms, zone, { month: "long", year: "numeric" })}</span>}
            </div>
          );
        })}
      </div>
      <AllDayRow days={days} lanes={lanes} shown={shownLanes} total={laneCount} open={allDayOpen} onOpen={setAllDayOpen} hues={hues} selected={selected} onSelect={onSelect} />
      <div ref={scrollRef} data-grid-scroll className="cal-hours">
        <div className="cal-hours-inner" style={{ height: GRID_PX }}>
          <div className="cal-gutter">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <div key={h} style={{ top: h * HOUR_PX - 7 }}>
                {hourLabel(h)}
              </div>
            ))}
          </div>
          <div data-grid className="cal-columns" onClick={(e) => e.target === e.currentTarget && onBackground()}>
            {/* Hour lines (and fainter half hours) under everything. */}
            <div className="cal-lines">
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} />
              ))}
            </div>
            {days.map((d, i) => (
              <div key={d} className={cx("cal-column", d === today && "is-today")}>
                {placed[i]!.map((p) => (
                  <Block key={eventKey(p.event)} p={p} zone={zone} hue={hues.get(p.event.calendar)} selected={selected === eventKey(p.event)} onOpen={onSelect} />
                ))}
              </div>
            ))}
            {todayAt >= 0 && <NowLine left={`${(todayAt / days.length) * 100}%`} width={`${100 / days.length}%`} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function Block({ p, zone, hue, selected, onOpen }: { p: Placed; zone: string; hue: number | undefined; selected: boolean; onOpen: SelectEvent }) {
  const e = p.event;
  const height = ((p.shownBottom - p.top) / 60) * HOUR_PX;
  const roomy = height >= 38;
  const s = startMs(e);
  const range = clockRange(s, endMs(e), zone);
  return (
    <button
      type="button"
      data-event={e.id}
      aria-label={`${titleOf(e)}, ${range}`}
      onClick={(ev) => onOpen(e, ev.currentTarget)}
      aria-pressed={selected}
      data-response={e.response}
      style={{
        ...hueStyle(hue),
        top: (p.top / 60) * HOUR_PX + 1,
        height: height - 2,
        left: `calc(${(p.column / p.columns) * 100}% + 2px)`,
        width: `calc(${(p.span / p.columns) * 100}% - ${p.column + p.span < p.columns ? 3 : 6}px)`,
      }}
      className={cx("cal-block", roomy && "is-roomy", p.startsBefore && "from-before", p.endsAfter && "until-after")}
    >
      <div className="cal-title">
        <span>{titleOf(e)}</span>
        {/* Side-by-side events keep the space for the title. */}
        {e.recurring && roomy && <Icon name={RepeatIcon} size={12} />}
        {joinLink(e) && roomy && <Icon name={Video01Icon} size={12} className="cal-video" />}
      </div>
      <div className="cal-hours-label">{roomy ? range : clock(s, zone)}</div>
      {roomy && height >= 64 && e.location && <div>{showMarks(e.location)}</div>}
    </button>
  );
}

function AllDayRow({
  days,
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
  lanes: Lane[];
  shown: number;
  total: number;
  open: boolean;
  onOpen: (open: boolean) => void;
  hues: Map<string, number>;
  selected: string | null;
  onSelect: SelectEvent;
}) {
  const hidden = lanes.filter((l) => l.lane >= shown);
  const rows = Math.max(shown, 1) + (hidden.length ? 1 : 0);
  return (
    <div className="cal-row">
      <div className="cal-gutter">
        {total > ALL_DAY_MAX ? (
          <button className="tb" aria-expanded={open} onClick={() => onOpen(!open)}>
            {open ? "Less" : "All day"}
          </button>
        ) : (
          "All day"
        )}
      </div>
      <div className="cal-columns" style={{ height: rows * ALL_DAY_LANE + 6 }}>
        <div className="cal-lanes">
          {days.map((d) => (
            <div key={d} className="cal-column" />
          ))}
        </div>
        {lanes
          .filter((l) => l.lane < shown)
          .map((l) => (
            <button
              key={eventKey(l.event)}
              data-event={l.event.id}
              onClick={(ev) => onSelect(l.event, ev.currentTarget)}
              aria-pressed={selected === eventKey(l.event)}
              data-response={l.event.response}
              style={{
                ...hueStyle(hues.get(l.event.calendar)),
                top: 3 + l.lane * ALL_DAY_LANE,
                height: ALL_DAY_LANE - 3,
                left: `calc(${(l.first / days.length) * 100}% + 2px)`,
                width: `calc(${(l.span / days.length) * 100}% - 5px)`,
              }}
              className={cx("cal-block cal-all-day", l.startsBefore && "from-before", l.endsAfter && "until-after")}
            >
              <span>{titleOf(l.event)}</span>
            </button>
          ))}
        {hidden.length > 0 &&
          days.map((d, i) => {
            const n = hidden.filter((l) => l.first <= i && l.first + l.span > i).length;
            return n ? (
              <button key={d} onClick={() => onOpen(true)} style={{ top: 3 + shown * ALL_DAY_LANE, left: `calc(${(i / days.length) * 100}% + 4px)` }} className="tb cal-more">
                +{n} more
              </button>
            ) : null;
          })}
      </div>
    </div>
  );
}

/** The now line across today's column, on its own clock, so the grid around it draws only when what it shows changes. */
function NowLine({ left, width }: { left: string; width: string }) {
  useMinute();
  const top = (wallMinutes(Date.now()) / 60) * HOUR_PX;
  return <div aria-hidden style={{ top, left, width }} className="cal-now" />;
}
