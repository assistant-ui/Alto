// The calendar's layout, in plain functions with no imports beyond types:
//
// - Time in a zone: an instant's wall clock, the instant of a wall-clock time (right over a clock change), and days
//   ("2026-10-27") with their arithmetic.
// - The days each view shows (week, day, agenda) and the weeks they are fetched in.
// - An event's piece of each day, by wall clock, so a day of 23 or 25 hours still has 24 rows; events that overlap, side by
//   side; all-day events, and those a day or longer, in lanes across the days.
import type { CalendarEvent } from "../backend/src/index";

const pad2 = (n: number) => String(n).padStart(2, "0");
const MINUTES_PER_DAY = 1440;
const DAY_MS = 86_400_000;
const MINUTE = 60_000;

// ---- Joining

const VIDEO_LINK = /https:\/\/(?:[\w-]+\.)*(?:meet\.google\.com|zoom\.us|zoom\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|around\.co|cal\.com\/video|app\.cal\.com\/video|meet\.jit\.si)\/[^\s<>"')\]]*/i;

/** How long before a meeting starts its Join button lights up (the event panel; the calendar's clock moves then). */
export const JOIN_EARLY_MS = 15 * 60_000;

/** The link to join: a video-call URL (Meet, Zoom, Teams...) in the event's meeting field, location or description. Undefined otherwise. */
export function joinLink(e: Pick<CalendarEvent, "meeting" | "location" | "description">): string | undefined {
  return [e.meeting, e.location, e.description].map((t) => VIDEO_LINK.exec(t ?? "")?.[0]).find(Boolean);
}

// ---- Time in a zone

type Wall = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(zone: string) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(zone, f);
  }
  return f;
}
/** Whether the runtime knows a zone. */
export function isZone(zone: string | undefined): zone is string {
  if (!zone) return false;
  try {
    formatter(zone);
    return true;
  } catch {
    return false;
  }
}

/** The zone dates and times show in: the device's, so the calendar follows a person who travels. */
export function deviceZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isZone(zone) ? zone : "UTC";
}

/** An instant's wall clock in `zone`. */
function wallAt(ms: number, zone: string): Wall {
  const p = Object.fromEntries(formatter(zone).formatToParts(ms).map((x) => [x.type, x.value]));
  return { year: +p.year!, month: +p.month!, day: +p.day!, hour: +p.hour! % 24, minute: +p.minute!, second: +p.second! };
}

/** The zone's offset from UTC at an instant, in ms (Los Angeles in summer: -7h). */
function offsetAt(ms: number, zone: string) {
  const w = wallAt(ms, zone);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in `zone`. A time that doesn't exist (the hour skipped in spring) lands an hour
 * on; one that happens twice (the hour repeated in autumn) is the first.
 */
function zonedTime(year: number, month: number, day: number, hour: number, minute: number, zone: string) {
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  // The offset an hour either side: the earlier of the two readings that fit is the first occurrence.
  const candidates = [offsetAt(asUtc - 3 * 3_600_000, zone), offsetAt(asUtc + 3 * 3_600_000, zone)].map((o) => asUtc - o);
  const fits = candidates.filter((ms) => {
    const w = wallAt(ms, zone);
    return w.hour === ((hour % 24) + 24) % 24 && w.minute === minute;
  });
  if (fits.length) return Math.min(...fits);
  // Skipped (spring forward): the same distance past the gap's start.
  return asUtc - offsetAt(asUtc - 3 * 3_600_000, zone);
}

/** "2026-10-27": a calendar day, zone-free. */
export type DayKey = string;
const dayKeyOf = (y: number, m: number, d: number): DayKey => `${y}-${pad2(m)}-${pad2(d)}`;
const parseKey = (key: DayKey) => {
  const [y, m, d] = key.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
};

/** The day an instant falls on in `zone`. */
export const dayOf = (ms: number, zone: string): DayKey => {
  const w = wallAt(ms, zone);
  return dayKeyOf(w.year, w.month, w.day);
};
/** A day `n` days on (or back). */
export function addDays(key: DayKey, n: number): DayKey {
  const { y, m, d } = parseKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return dayKeyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
/** Whole days from `a` to `b`. */
const daysBetween = (a: DayKey, b: DayKey) => {
  const x = parseKey(a);
  const y = parseKey(b);
  return Math.round((Date.UTC(y.y, y.m - 1, y.d) - Date.UTC(x.y, x.m - 1, x.d)) / DAY_MS);
};
/** 0 (Sunday) to 6. */
const weekdayOf = (key: DayKey) => {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
/** Midnight starting the day, in `zone`. */
export const dayStart = (key: DayKey, zone: string) => {
  const { y, m, d } = parseKey(key);
  return zonedTime(y, m, d, 0, 0, zone);
};
/** An instant's wall-clock minutes into its day in `zone`. */
export const wallMinutes = (ms: number, zone: string) => {
  const w = wallAt(ms, zone);
  return w.hour * 60 + w.minute;
};

// ---- Views and ranges

export type CalendarView = "week" | "day" | "agenda";
/** Weeks start on Monday. */
const WEEK_STARTS_ON = 1;
/** How many days the agenda lists. */
const AGENDA_DAYS = 14;

const weekOf = (key: DayKey): DayKey => addDays(key, -((weekdayOf(key) - WEEK_STARTS_ON + 7) % 7));

/** The days a view shows around `anchor`. */
export function visibleDays(view: CalendarView, anchor: DayKey): DayKey[] {
  const first = view === "week" ? weekOf(anchor) : anchor;
  const n = view === "week" ? 7 : view === "day" ? 1 : AGENDA_DAYS;
  return Array.from({ length: n }, (_, i) => addDays(first, i));
}

/** The month a day is in ("2026-11"). */
export const monthOf = (key: DayKey) => key.slice(0, 7);
/** The month `n` months from `month`. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = new Date(Date.UTC(y!, m! - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}`;
}
/** The date picker's grid for a month: six whole weeks (Monday first) from the week its 1st is in. */
export const monthGrid = (month: string): DayKey[] => {
  const first = weekOf(`${month}-01`);
  return Array.from({ length: 42 }, (_, i) => addDays(first, i));
};

/**
 * Where a horizontal swipe across the grid goes, once the finger lifts: 1 on (it went left), -1 back, 0 nowhere (it
 * snaps back). Far enough is a quarter of the width; a quick flick counts from 30 px.
 */
export function swipeStep(dx: number, ms: number, width: number): -1 | 0 | 1 {
  const far = Math.abs(dx) >= width * 0.25;
  const flick = Math.abs(dx) >= 30 && Math.abs(dx) / Math.max(ms, 1) >= 0.45;
  if (!far && !flick) return 0;
  return dx < 0 ? 1 : -1;
}

/** Where prev and next go: a week, a day, or the agenda's span. */
export const stepAnchor = (view: CalendarView, anchor: DayKey, dir: 1 | -1) => addDays(anchor, dir * (view === "week" ? 7 : view === "day" ? 1 : AGENDA_DAYS));

type KeyAction = { kind: "step"; dir: 1 | -1 } | { kind: "today" } | { kind: "view"; view: CalendarView };

/** What a key does: ←/→ (or K/J) step back and on, T today, W/D/A the views. Nothing with a modifier. */
export function keyAction(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, narrow: boolean): KeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "ArrowRight" || k === "j") return { kind: "step", dir: 1 };
  if (k === "ArrowLeft" || k === "k") return { kind: "step", dir: -1 };
  if (k === "t") return { kind: "today" };
  if (k === "w") return narrow ? null : { kind: "view", view: "week" };
  if (k === "d") return { kind: "view", view: "day" };
  if (k === "a") return { kind: "view", view: "agenda" };
  return null;
}

/**
 * The weeks a range is fetched in: each one cached on its own, so stepping a day, switching views or coming back a week
 * reuses what's there. `pad` adds a week either side (fetched ahead, so prev and next are instant).
 */
export function chunksFor(days: DayKey[], pad = 0): DayKey[] {
  const first = addDays(weekOf(days[0]!), -7 * pad);
  const last = weekOf(days[days.length - 1]!);
  const out: DayKey[] = [];
  for (let w = first; daysBetween(w, last) >= -7 * pad; w = addDays(w, 7)) out.push(w);
  return out;
}

/** A week chunk's range, as the backend takes it (ISO instants). */
export const chunkRange = (week: DayKey, zone: string) => [new Date(dayStart(week, zone)).toISOString(), new Date(dayStart(addDays(week, 7), zone)).toISOString()] as const;

/** One event among those of several calendars: on two of them, it is there twice. */
export const eventKey = (e: Pick<CalendarEvent, "calendar" | "id">) => `${e.calendar}|${e.id}`;

/** Events from several chunks (and calendars) once each, in start order. */
export function mergeEvents(lists: CalendarEvent[][], zone: string): CalendarEvent[] {
  const byId = new Map<string, CalendarEvent>();
  for (const list of lists) for (const e of list) byId.set(eventKey(e), e);
  return [...byId.values()].sort((a, b) => startMs(a, zone) - startMs(b, zone) || endMs(b, zone) - endMs(a, zone));
}

// ---- Where an event sits

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A start or end as an instant; a date is midnight in `zone` (all-day events are the same days everywhere). */
const instant = (value: string, zone: string) => (DATE.test(value) ? dayStart(value, zone) : Date.parse(value));
export const startMs = (e: Pick<CalendarEvent, "start">, zone: string) => instant(e.start, zone);
export const endMs = (e: Pick<CalendarEvent, "end" | "start">, zone: string) => Math.max(instant(e.end, zone), instant(e.start, zone));

/** All-day, or a timed event a day or longer: it goes in the all-day row. */
const spansDays = (e: CalendarEvent, zone: string) => !!e.allDay || DATE.test(e.start) || endMs(e, zone) - startMs(e, zone) >= DAY_MS;

/** The days an all-day row event covers (first and last, inclusive). */
export function daySpan(e: CalendarEvent, zone: string): { first: DayKey; last: DayKey } {
  if (e.allDay || DATE.test(e.start)) {
    const first = e.start.slice(0, 10);
    const end = e.end.slice(0, 10);
    return { first, last: daysBetween(first, end) >= 1 ? addDays(end, -1) : first };
  }
  const s = startMs(e, zone);
  const en = endMs(e, zone);
  // A timed span ending at midnight doesn't reach into the next day.
  return { first: dayOf(s, zone), last: dayOf(Math.max(s, en - 1), zone) };
}

/** One timed event's piece of one day: minutes of wall clock from midnight (0–1440). */
export type Segment = { event: CalendarEvent; day: DayKey; top: number; bottom: number; startsBefore: boolean; endsAfter: boolean };

/** Each timed event's piece of the day (an overnight event has one each side of midnight), shortest shown as 15 minutes. */
export function daySegments(events: CalendarEvent[], day: DayKey, zone: string): Segment[] {
  const from = dayStart(day, zone);
  const to = dayStart(addDays(day, 1), zone);
  const out: Segment[] = [];
  for (const e of events) {
    if (spansDays(e, zone)) continue;
    const s = startMs(e, zone);
    const en = endMs(e, zone);
    // Ended by midnight (a zero-length event at midnight still shows on its day).
    if (s >= to || (en <= from && s !== from)) continue;
    const startsBefore = s < from;
    const endsAfter = en > to;
    const top = startsBefore ? 0 : wallMinutes(s, zone);
    let bottom = endsAfter || en === to ? MINUTES_PER_DAY : wallMinutes(en, zone);
    // Across the autumn change the wall clock can run backwards inside one event: keep it in the day, in order.
    if (bottom < top) bottom = Math.min(MINUTES_PER_DAY, top + Math.round((en - Math.max(s, from)) / MINUTE));
    out.push({ event: e, day, top, bottom: Math.max(bottom, top), startsBefore, endsAfter });
  }
  return out;
}

/** The shortest an event is drawn (minutes), so a zero-length or 5-minute one can still be read and clicked. */
const MIN_SHOWN = 20;

/**
 * A placed event: its column of the cluster's `columns`, `span` columns wide, drawn down to `shownBottom` (its real
 * bottom, or more for a very short one: up to MIN_SHOWN, but never over the next event below it).
 */
export type Placed = Segment & { column: number; columns: number; span: number; shownBottom: number };

/** The minutes a segment really takes (a zero-length one holds its minute, so two at once still go side by side). */
const realEnd = (s: Segment) => Math.max(s.bottom, s.top + 1);
/** Whether two segments need to go side by side: they share time (touching end to start doesn't). */
const clash = (a: Segment, b: Segment) => a.top < realEnd(b) && b.top < realEnd(a);

/**
 * Overlapping events side by side, as Google Calendar does: events that overlap (directly or through others) share
 * the width; each takes the first column free when it starts, and stretches right over columns nobody needs during it.
 * Overlap is by real times only: back to back isn't overlap, and a short event's drawn height (MIN_SHOWN) never splits
 * columns; it shrinks to end where the next event below it starts instead.
 */
export function layoutDay(segments: Segment[]): Placed[] {
  const sorted = [...segments].sort((a, b) => a.top - b.top || b.bottom - b.top - (a.bottom - a.top) || a.event.summary.localeCompare(b.event.summary));
  const n = sorted.length;
  // Clusters: the segments joined by clashes, directly or through others.
  const root = sorted.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (clash(sorted[i]!, sorted[j]!)) root[find(j)] = find(i);
  // Each takes the first column where nothing it clashes with already sits.
  const column: number[] = [];
  for (let i = 0; i < n; i++) {
    let c = 0;
    while (sorted.some((o, j) => j < i && column[j] === c && clash(o, sorted[i]!))) c++;
    column[i] = c;
  }
  const columnsOf = new Map<number, number>();
  for (let i = 0; i < n; i++) columnsOf.set(find(i), Math.max(columnsOf.get(find(i)) ?? 0, column[i]! + 1));
  const out: Placed[] = sorted.map((seg, i) => {
    const columns = columnsOf.get(find(i))!;
    // Stretch right while the next column is free for the whole of it.
    let span = 1;
    while (column[i]! + span < columns && !sorted.some((o, j) => column[j] === column[i]! + span && find(j) === find(i) && clash(o, seg))) span++;
    return { ...seg, column: column[i]!, columns, span, shownBottom: seg.bottom };
  });
  // A very short one is drawn MIN_SHOWN tall, unless the next event below it (in any part of its width) starts sooner.
  const x = (p: Placed) => [p.column / p.columns, (p.column + p.span) / p.columns] as const;
  for (const p of out) {
    if (p.bottom - p.top >= MIN_SHOWN) continue;
    const [l, r] = x(p);
    let limit = p.top + MIN_SHOWN;
    for (const o of out) {
      const [ol, or] = x(o);
      if (o !== p && o.top > p.top && ol < r && l < or) limit = Math.min(limit, o.top);
    }
    p.shownBottom = Math.max(p.bottom, limit);
  }
  return out;
}

export type Lane = { event: CalendarEvent; first: number; span: number; lane: number; startsBefore: boolean; endsAfter: boolean };

/** All-day row: each event across the days it covers (clipped to the view), in the first lane free for all of them. */
export function allDayLanes(events: CalendarEvent[], days: DayKey[], zone: string): Lane[] {
  const firstDay = days[0]!;
  const lastDay = days[days.length - 1]!;
  const items = events
    .filter((e) => spansDays(e, zone))
    .map((e) => ({ e, ...daySpan(e, zone) }))
    .filter((x) => x.last >= firstDay && x.first <= lastDay)
    .map((x) => {
      const first = Math.max(0, daysBetween(firstDay, x.first));
      const last = Math.min(days.length - 1, daysBetween(firstDay, x.last));
      return { ...x, from: first, to: last };
    })
    .sort((a, b) => a.from - b.from || b.to - b.from - (a.to - a.from) || a.e.summary.localeCompare(b.e.summary));
  const lanes: number[] = [];
  return items.map((x) => {
    let lane = 0;
    while (lanes[lane] !== undefined && lanes[lane]! >= x.from) lane++;
    lanes[lane] = x.to;
    return { event: x.e, first: x.from, span: x.to - x.from + 1, lane, startsBefore: x.first < firstDay, endsAfter: x.last > lastDay };
  });
}

/** The agenda: each day that has events, with its events (all-day first), in order. */
export function agendaDays(events: CalendarEvent[], days: DayKey[], zone: string) {
  return days
    .map((day) => {
      const from = dayStart(day, zone);
      const to = dayStart(addDays(day, 1), zone);
      const allDay = events.filter((e) => spansDays(e, zone) && (() => {
        const s = daySpan(e, zone);
        return s.first <= day && s.last >= day;
      })());
      const timed = events.filter((e) => !spansDays(e, zone) && startMs(e, zone) < to && (endMs(e, zone) > from || (startMs(e, zone) >= from && startMs(e, zone) < to)));
      return { day, events: [...allDay, ...timed.sort((a, b) => startMs(a, zone) - startMs(b, zone))] };
    })
    .filter((d) => d.events.length);
}

/** Each calendar's hue, in the legend's order (the same calendar keeps its colour while the list stays the same). */
const HUES = [262, 152, 28, 205, 330, 85, 0, 180];
export const hueFor = (index: number) => HUES[index % HUES.length]!;
