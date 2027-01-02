// The calendar's week and day views: a header of days, the all-day row, then 24 hours of grid (scrolling), with the
// current time as a line across today.
//
// Where the person lets Calendar change events: a drag over empty grid, or a press on it, draws a new one (`onDraw`); a drag
// of an event moves it, and one of its lower edge makes it longer or shorter (`onMove`). A finger only presses: its drags
// scroll, and sideways go to another day (swipe.ts).
import { RepeatIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { cx, Icon } from "alto-ui/kit";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { CalendarEvent } from "../backend/src/index";
import { addDays, allDayLanes, daySegments, dayStart, dragSpan, endMs, eventKey, joinLink, layoutDay, moved, startMs, wallMinutes, type DayKey, type Lane, type Placed, type Point, type Span } from "./calendar";
import { clock, clockRange, dayLabel, hourLabel, hueStyle, rsvpLabel, titleOf } from "./parts";

const blockLabel = (e: CalendarEvent) => e.response && e.response !== "accepted" ? `${titleOf(e)}, ${rsvpLabel(e.response)}` : titleOf(e);

const HOUR_PX = 48;
const GRID_PX = HOUR_PX * 24;
const ALL_DAY_LANE = 22;
const ALL_DAY_MAX = 3;
/** How far the pointer goes before a press is a drag. */
const DRAG_PX = 4;
type SelectEvent = (event: CalendarEvent, button: HTMLButtonElement) => void;
type Mode = "move" | "resize";
type StartDrag = (e: ReactPointerEvent, event: CalendarEvent, mode: Mode) => void;
/** An event on its way with the pointer. `grab`: how far into it, in minutes, it was taken. `going`: it went far enough to be one. */
type Drag = { event: CalendarEvent; mode: Mode; x: number; y: number; grab: number; going: boolean; to: Point };
/** An event as it is being made, or as its times are typed. Without a `title`, a new one. */
export type Draft = Span & { allDay: boolean; title?: string; hue?: number };

export function TimeGrid({
  days,
  zone,
  today,
  events,
  hues,
  selected,
  onSelect,
  onBackground,
  canChange,
  draft,
  onDraw,
  onMove,
}: {
  days: DayKey[];
  zone: string;
  today: DayKey;
  events: CalendarEvent[];
  hues: Map<string, number>;
  selected: string | null;
  onSelect: SelectEvent;
  /** A press on empty grid. True: that was for something else, and draws nothing. */
  onBackground: () => boolean;
  canChange: (event: CalendarEvent) => boolean;
  /** The new event, or the one whose times are typed, as it would be. */
  draft?: Draft;
  /** Left out: nothing can be made here. */
  onDraw?: (draft: Draft) => void;
  onMove: (event: CalendarEvent, span: Span) => void;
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

  const columns = useRef<HTMLDivElement>(null);
  const pointAt = (x: number, y: number): Point => {
    const r = columns.current!.getBoundingClientRect();
    const i = Math.min(days.length - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * days.length)));
    return { day: days[i]!, minutes: Math.min(Math.max(((y - r.top) / GRID_PX) * 1440, 0), 1440) };
  };

  // Drawing a new one, within its day.
  const [drawing, setDrawing] = useState<{ day: DayKey; from: number; to: number } | null>(null);
  /** What pressed last: not every browser says it of a click. */
  const pressedBy = useRef("");
  const startDrawing = (e: ReactPointerEvent) => {
    pressedBy.current = e.pointerType;
    if (!onDraw || e.button !== 0 || e.pointerType === "touch" || e.target !== e.currentTarget || onBackground()) return;
    const { day, minutes } = pointAt(e.clientX, e.clientY);
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrawing({ day, from: minutes, to: minutes });
  };
  const goDrawing = (e: ReactPointerEvent) => drawing && setDrawing({ ...drawing, to: pointAt(e.clientX, e.clientY).minutes });
  const endDrawing = (e: ReactPointerEvent) => {
    if (!drawing) return;
    setDrawing(null);
    onDraw?.({ ...dragSpan(drawing.day, drawing.from, pointAt(e.clientX, e.clientY).minutes), allDay: false });
  };
  const press = (e: MouseEvent) => {
    if (e.target !== e.currentTarget) return;
    // With a mouse it was a drag, however short (startDrawing).
    if (onDraw && pressedBy.current !== "touch") return;
    if (onBackground() || !onDraw) return;
    const { day, minutes } = pointAt(e.clientX, e.clientY);
    onDraw({ ...dragSpan(day, minutes, minutes), allDay: false });
  };

  const [drag, setDrag] = useState<Drag | null>(null);
  /** A drag ends in a click on what it took, which opens nothing. */
  const dragged = useRef(false);
  const startDrag: StartDrag = (e, event, mode) => {
    if (e.button !== 0 || e.pointerType === "touch" || !canChange(event)) return;
    e.stopPropagation();
    const p = pointAt(e.clientX, e.clientY);
    // One from the day before was taken that much later.
    const into = p.minutes - wallMinutes(startMs(event)) + (startMs(event) < dayStart(p.day) ? 1440 : 0);
    setDrag({ event, mode, x: e.clientX, y: e.clientY, grab: mode === "move" ? into : 0, going: false, to: p });
  };
  useEffect(() => {
    if (!drag) return;
    const to = (e: PointerEvent): Point => {
      const p = pointAt(e.clientX, e.clientY);
      const minutes = p.minutes - drag.grab;
      // Its start may be the day before the one it is held over.
      return minutes < 0 && drag.mode === "move" && drag.grab > 1440 - wallMinutes(startMs(drag.event)) ? { day: addDays(p.day, -1), minutes: minutes + 1440 } : { day: p.day, minutes };
    };
    const far = (e: PointerEvent) => drag.going || Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) > DRAG_PX;
    const move = (e: PointerEvent) => setDrag((d) => d && { ...d, going: far(e), to: to(e) });
    // Where it is let go, not where the last move was drawn.
    const up = (e: PointerEvent) => {
      setDrag(null);
      if (!far(e)) return;
      dragged.current = true;
      setTimeout(() => (dragged.current = false));
      const span = moved(drag.event, to(e), drag.mode);
      if (span.start !== startMs(drag.event) || span.end !== endMs(drag.event)) onMove(drag.event, span);
    };
    const stop = () => setDrag(null);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      stop();
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", stop);
    addEventListener("keydown", key, true);
    return () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", stop);
      removeEventListener("keydown", key, true);
    };
  }, [drag]);
  const open: SelectEvent = (event, button) => void (dragged.current || onSelect(event, button));

  const going = drag?.going ? drag : undefined;
  const shownDraft = drawing ? dragSpan(drawing.day, drawing.from, drawing.to) : draft && !draft.allDay ? draft : undefined;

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
      <AllDayRow days={days} lanes={lanes} shown={shownLanes} total={laneCount} open={allDayOpen} onOpen={setAllDayOpen} hues={hues} selected={selected} onSelect={onSelect} draft={draft?.allDay ? draft : undefined} onDraw={onDraw && ((day) => void (onBackground() || onDraw({ start: dayStart(day), end: dayStart(addDays(day, 1)), allDay: true })))} />
      <div ref={scrollRef} data-grid-scroll className="cal-hours">
        <div className="cal-hours-inner" style={{ height: GRID_PX }}>
          <div className="cal-gutter">
            {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
              <div key={h} style={{ top: h * HOUR_PX - 7 }}>
                {hourLabel(h)}
              </div>
            ))}
          </div>
          <div ref={columns} data-grid className={cx("cal-columns", onDraw && "can-draw")} onPointerDown={startDrawing} onPointerMove={goDrawing} onPointerUp={endDrawing} onPointerCancel={() => setDrawing(null)} onClick={press}>
            {/* Hour lines (and fainter half hours) under everything. */}
            <div className="cal-lines">
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} />
              ))}
            </div>
            {days.map((d, i) => (
              <div key={d} className={cx("cal-column", d === today && "is-today")}>
                {placed[i]!.map((p) => (
                  <Block key={eventKey(p.event)} p={p} zone={zone} hue={hues.get(p.event.calendar)} selected={selected === eventKey(p.event)} onOpen={open} onDrag={canChange(p.event) ? startDrag : undefined} dragging={!!going && eventKey(going.event) === eventKey(p.event)} />
                ))}
              </div>
            ))}
            {going && <Ghost days={days} zone={zone} span={moved(going.event, going.to, going.mode)} title={titleOf(going.event)} hue={hues.get(going.event.calendar)} />}
            {shownDraft && <Ghost days={days} zone={zone} span={shownDraft} title={(!drawing && draft?.title) || "New event"} hue={drawing ? undefined : draft?.hue} />}
            {todayAt >= 0 && <NowLine left={`${(todayAt / days.length) * 100}%`} width={`${100 / days.length}%`} />}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Where an event would be: one that is dragged, or not made yet. */
function Ghost({ days, zone, span, title, hue }: { days: DayKey[]; zone: string; span: Span; title: string; hue?: number }) {
  const event: CalendarEvent = { id: "", calendar: "", summary: title, start: new Date(span.start).toISOString(), end: new Date(span.end).toISOString(), allDay: false };
  return days.map((day, i) =>
    daySegments([event], day).map((s) => (
      <div
        key={day}
        data-ghost
        className="cal-block cal-ghost is-roomy"
        style={{ ...hueStyle(hue), top: (s.top / 60) * HOUR_PX + 1, height: Math.max(((s.bottom - s.top) / 60) * HOUR_PX - 2, 18), left: `calc(${(i / days.length) * 100}% + 2px)`, width: `calc(${100 / days.length}% - 6px)` }}
      >
        <div className="cal-title">
          <span>{title}</span>
        </div>
        <div className="cal-hours-label">{clockRange(span.start, span.end, zone)}</div>
      </div>
    )),
  );
}

/** `onDrag`: it can be moved. */
function Block({ p, zone, hue, selected, onOpen, onDrag, dragging }: { p: Placed; zone: string; hue: number | undefined; selected: boolean; onOpen: SelectEvent; onDrag?: StartDrag; dragging: boolean }) {
  const e = p.event;
  const height = ((p.shownBottom - p.top) / 60) * HOUR_PX;
  const roomy = height >= 38;
  const s = startMs(e);
  const range = clockRange(s, endMs(e), zone);
  return (
    <button
      type="button"
      data-event={e.id}
      aria-label={`${blockLabel(e)}, ${range}`}
      onClick={(ev) => onOpen(e, ev.currentTarget)}
      onPointerDown={onDrag && ((ev) => onDrag(ev, e, "move"))}
      aria-pressed={selected}
      data-response={e.response}
      style={{
        ...hueStyle(hue),
        top: (p.top / 60) * HOUR_PX + 1,
        height: height - 2,
        left: `calc(${(p.column / p.columns) * 100}% + 2px)`,
        width: `calc(${(p.span / p.columns) * 100}% - ${p.column + p.span < p.columns ? 3 : 6}px)`,
      }}
      className={cx("cal-block", roomy && "is-roomy", onDrag && "can-move", dragging && "is-dragged", p.startsBefore && "from-before", p.endsAfter && "until-after")}
    >
      <div className="cal-title">
        <span>{titleOf(e)}</span>
        {/* Side-by-side events keep the space for the title. */}
        {e.recurring && roomy && <Icon name={RepeatIcon} size={12} />}
        {joinLink(e) && roomy && <Icon name={Video01Icon} size={12} className="cal-video" />}
      </div>
      <div className="cal-hours-label">{roomy ? range : clock(s, zone)}</div>
      {roomy && height >= 64 && e.location && <div>{showMarks(e.location)}</div>}
      {onDrag && !p.endsAfter && <div className="cal-edge" onPointerDown={(ev) => onDrag(ev, e, "resize")} />}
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
  draft,
  onDraw,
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
  draft?: Draft;
  /** A press on a day's empty row. */
  onDraw?: (day: DayKey) => void;
}) {
  const hidden = lanes.filter((l) => l.lane >= shown);
  const rows = Math.max(shown, 1) + (hidden.length || (draft && shown) ? 1 : 0);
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
            <div key={d} className={cx("cal-column", onDraw && "can-draw")} onClick={onDraw && (() => onDraw(d))}>
              {draft && dayStart(d) >= draft.start && dayStart(d) < draft.end && <div data-ghost className="cal-block cal-ghost cal-all-day" style={{ ...hueStyle(draft.hue), top: 3 + Math.max(rows - 1, 0) * ALL_DAY_LANE, height: ALL_DAY_LANE - 3, insetInline: 2 }}><span>{draft.title ?? "New event"}</span></div>}
            </div>
          ))}
        </div>
        {lanes
          .filter((l) => l.lane < shown)
          .map((l) => (
            <button
              key={eventKey(l.event)}
              data-event={l.event.id}
              aria-label={blockLabel(l.event)}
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
