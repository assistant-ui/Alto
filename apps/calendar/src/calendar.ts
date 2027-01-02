// The calendar's layout, in plain functions:
//
// - Time in the device's own zone, which is the page's: days ("2026-10-27") with their arithmetic, and an instant's wall
//   clock in them (right over a clock change).
// - The days each view shows (week, day, agenda) and the weeks they are fetched in.
// - An event's piece of each day, by wall clock, so a day of 23 or 25 hours still has 24 rows; events that overlap, side by
//   side; all-day events, and those a day or longer, in lanes across the days.
// - Dragging: where a drag on the grid puts an event, by wall clock, in quarter hours.
import type { CalendarEvent } from "../backend/src/index";
import { answerRank } from "../shared/answers";
import { wordsOf } from "../shared/words";

const pad2 = (n: number) => String(n).padStart(2, "0");
const MINUTES_PER_DAY = 1440;
const DAY_MS = 86_400_000;
const MINUTE = 60_000;

// ---- Joining

const VIDEO_LINK = /https:\/\/(?:[\w-]+\.)*(?:meet\.google\.com|zoom\.us|zoom\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|around\.co|cal\.com\/video|app\.cal\.com\/video|meet\.jit\.si)\/[^\s<>"')\]}]*/i;
// Keep /u separate from VIDEO_LINK's /i so the scheme and host match only ASCII.
const LINK_END = /[\p{Ps}\p{Pe}\p{Pf}\p{Quotation_Mark}\p{Terminal_Punctuation}\p{Dash}…⋮⋯⋰⋱︙ຯ᠁]/u.source;
// Prose can follow non-ASCII punctuation without a space. A password can end in a hyphen.
const LINK_CUT = new RegExp(String.raw`(?!\p{ASCII})${LINK_END}`, "u");
const LINK_TRIM = new RegExp(`(?:(?!-)${LINK_END})+$`, "u");

/** How long before a meeting starts its Join button lights up (the event panel; the calendar's clock moves then). */
export const JOIN_EARLY_MS = 15 * 60_000;

/** The event's own video link, or the first one in its location or notes without the punctuation that ends the sentence. */
export function joinLink(e: Pick<CalendarEvent, "meeting" | "location" | "description">): string | undefined {
  const video = (text = "") => VIDEO_LINK.exec(text)?.[0].split(LINK_CUT, 1)[0];
  const meeting = video(e.meeting);
  if (meeting) return meeting;
  const link = video(e.location) ?? video(e.description && wordsOf(e.description));
  return link?.replace(LINK_TRIM, "");
}

// ---- Time, in the device's own zone

/** Whether the runtime knows a zone. */
export function isZone(zone: string | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** No name means use the device's clock, which can still have an offset. Only a name Intl rejects needs UTC. */
export function deviceZone(): string {
  const zone: string | undefined = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!zone) return "";
  return isZone(zone) ? zone : "UTC";
}

/** Cached formatters and weeks both depend on the local offset when the zone has no name. */
export const zoneKey = (zone: string) => zone || new Date().getTimezoneOffset();

/** "2026-10-27": a calendar day, zone-free. */
export type DayKey = string;
const dayKeyOf = (y: number, m: number, d: number): DayKey => `${y}-${pad2(m)}-${pad2(d)}`;
const parseKey = (key: DayKey) => {
  const [y, m, d] = key.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
};

/** The day an instant falls on here. */
export const dayOf = (ms: number): DayKey => {
  const d = new Date(ms);
  return dayKeyOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
};
/** A day `n` days on (or back). */
export function addDays(key: DayKey, n: number): DayKey {
  const { y, m, d } = parseKey(key);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return dayKeyOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
/** Whole days from `a` to `b`. */
export const daysBetween = (a: DayKey, b: DayKey) => {
  const x = parseKey(a);
  const y = parseKey(b);
  return Math.round((Date.UTC(y.y, y.m - 1, y.d) - Date.UTC(x.y, x.m - 1, x.d)) / DAY_MS);
};
/** 0 (Sunday) to 6. */
const weekdayOf = (key: DayKey) => {
  const { y, m, d } = parseKey(key);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
};
/** The first instant of the day here: midnight, or where the clock skips that, what comes after. */
export const dayStart = (key: DayKey) => {
  const { y, m, d } = parseKey(key);
  return new Date(y, m - 1, d).getTime();
};

/** An instant's wall-clock minutes into its day here. */
export const wallMinutes = (ms: number) => {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
};

/** The instant `minutes` of wall clock into a day here (1440: the next midnight). One the clock skips is as much later. */
export const wallInstant = (key: DayKey, minutes: number) => {
  const { y, m, d } = parseKey(key);
  return new Date(y, m - 1, d, 0, minutes).getTime();
};

// ---- Views and ranges

export type CalendarView = "week" | "day" | "agenda";
/** Weeks start on Monday. */
export const WEEK_STARTS_ON = 1;
/** How many days the agenda lists. */
const AGENDA_DAYS = 14;

const weekOf = (key: DayKey): DayKey => addDays(key, -((weekdayOf(key) - WEEK_STARTS_ON + 7) % 7));

/** The days a view shows around `anchor`. */
export function visibleDays(view: CalendarView, anchor: DayKey): DayKey[] {
  const first = view === "week" ? weekOf(anchor) : anchor;
  const n = view === "week" ? 7 : view === "day" ? 1 : AGENDA_DAYS;
  return Array.from({ length: n }, (_, i) => addDays(first, i));
}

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

type KeyAction = { kind: "step"; dir: 1 | -1 } | { kind: "today" } | { kind: "view"; view: CalendarView } | { kind: "new" } | { kind: "remove" };

/** What a key does: ←/→ (or K/J) step back and on, T today, W/D/A the views, N (or C) a new event, Delete takes the open one off. Nothing with a modifier. */
export function keyAction(e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean }, narrow: boolean): KeyAction | null {
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  if (k === "ArrowRight" || k === "j") return { kind: "step", dir: 1 };
  if (k === "ArrowLeft" || k === "k") return { kind: "step", dir: -1 };
  if (k === "t") return { kind: "today" };
  if (k === "w") return narrow ? null : { kind: "view", view: "week" };
  if (k === "d") return { kind: "view", view: "day" };
  if (k === "a") return { kind: "view", view: "agenda" };
  if (k === "n" || k === "c") return { kind: "new" };
  if (k === "Delete" || k === "Backspace") return { kind: "remove" };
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
export const chunkRange = (week: DayKey) => [new Date(dayStart(week)).toISOString(), new Date(dayStart(addDays(week, 7))).toISOString()] as const;

/** One event among those of several calendars: on two of them, it is there twice. */
export const eventKey = (e: Pick<CalendarEvent, "calendar" | "id">) => `${e.calendar}|${e.id}`;

/** Events from several chunks and calendars once each, in start order. A meeting on several is the copy the person can change, else the one with the best answer (answerRank), else the first. */
export function mergeEvents(lists: CalendarEvent[][], canChange: (e: CalendarEvent) => boolean): CalendarEvent[] {
  const better = (a: CalendarEvent, b: CalendarEvent) => Number(canChange(b)) - Number(canChange(a)) || answerRank(a) - answerRank(b);
  const byId = new Map<string, CalendarEvent>();
  for (const list of lists) for (const e of list) byId.set(eventKey(e), e);
  const meetings = new Map<string, CalendarEvent>();
  for (const [key, e] of byId) {
    const meeting = e.uid ? `${e.uid}|${startMs(e)}` : key;
    const had = meetings.get(meeting);
    if (!had || better(e, had) < 0) meetings.set(meeting, e);
  }
  return [...meetings.values()].sort((a, b) => startMs(a) - startMs(b) || endMs(b) - endMs(a));
}

// ---- Where an event sits

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A start or end as an instant; a date is the start of that day here (all-day events are the same days everywhere). */
const instant = (value: string) => (DATE.test(value) ? dayStart(value) : Date.parse(value));
export const startMs = (e: Pick<CalendarEvent, "start">) => instant(e.start);
export const endMs = (e: Pick<CalendarEvent, "end" | "start">) => Math.max(instant(e.end), instant(e.start));

/** All-day, or a timed event a day or longer: it goes in the all-day row. */
const spansDays = (e: CalendarEvent) => !!e.allDay || DATE.test(e.start) || endMs(e) - startMs(e) >= DAY_MS;

/** The days an all-day row event covers (first and last, inclusive). */
export function daySpan(e: CalendarEvent): { first: DayKey; last: DayKey } {
  if (e.allDay || DATE.test(e.start)) {
    const first = e.start.slice(0, 10);
    const end = e.end.slice(0, 10);
    return { first, last: daysBetween(first, end) >= 1 ? addDays(end, -1) : first };
  }
  const s = startMs(e);
  const en = endMs(e);
  // A timed span ending at midnight doesn't reach into the next day.
  return { first: dayOf(s), last: dayOf(Math.max(s, en - 1)) };
}

/** One timed event's piece of one day: minutes of wall clock from midnight (0–1440). */
export type Segment = { event: CalendarEvent; day: DayKey; top: number; bottom: number; startsBefore: boolean; endsAfter: boolean };

/** Each timed event's piece of the day (an overnight event has one each side of midnight), shortest shown as 15 minutes. */
export function daySegments(events: CalendarEvent[], day: DayKey): Segment[] {
  const from = dayStart(day);
  const to = dayStart(addDays(day, 1));
  const out: Segment[] = [];
  for (const e of events) {
    if (spansDays(e)) continue;
    const s = startMs(e);
    const en = endMs(e);
    // Ended by midnight (a zero-length event at midnight still shows on its day).
    if (s >= to || (en <= from && s !== from)) continue;
    const startsBefore = s < from;
    const endsAfter = en > to;
    const top = startsBefore ? 0 : wallMinutes(s);
    let bottom = endsAfter || en === to ? MINUTES_PER_DAY : wallMinutes(en);
    // When the clock goes back, an event can end at the same wall minute or an earlier one.
    const segmentStart = Math.max(s, from);
    const repeatedMinute = bottom === top && new Date(segmentStart).getTimezoneOffset() !== new Date(en).getTimezoneOffset();
    if (bottom < top || repeatedMinute) bottom = Math.min(MINUTES_PER_DAY, top + Math.round((en - segmentStart) / MINUTE));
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
export function allDayLanes(events: CalendarEvent[], days: DayKey[]): Lane[] {
  const firstDay = days[0]!;
  const lastDay = days[days.length - 1]!;
  const items = events
    .filter((e) => spansDays(e))
    .map((e) => ({ e, ...daySpan(e) }))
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
export function agendaDays(events: CalendarEvent[], days: DayKey[]) {
  return days
    .map((day) => {
      const from = dayStart(day);
      const to = dayStart(addDays(day, 1));
      const allDay = events.filter((e) => spansDays(e) && (() => {
        const s = daySpan(e);
        return s.first <= day && s.last >= day;
      })());
      const timed = events.filter((e) => !spansDays(e) && startMs(e) < to && (endMs(e) > from || (startMs(e) >= from && startMs(e) < to)));
      return { day, events: [...allDay, ...timed.sort((a, b) => startMs(a) - startMs(b))] };
    })
    .filter((d) => d.events.length);
}

// ---- Dragging

/** The grid's step: a quarter of an hour. */
const SNAP = 15;
const inDay = (minutes: number) => Math.min(Math.max(minutes, 0), MINUTES_PER_DAY);
/** A point on the grid. */
export type Point = { day: DayKey; minutes: number };
export type Span = { start: number; end: number };

/** What a drag over empty grid covers: the quarter hours it touched in its day, half an hour at least. */
export function dragSpan(day: DayKey, from: number, to: number): Span {
  const start = wallInstant(day, inDay(Math.floor(Math.min(from, to) / SNAP) * SNAP));
  const end = wallInstant(day, inDay(Math.ceil(Math.max(from, to) / SNAP) * SNAP));
  return { start, end: Math.max(end, start + 2 * SNAP * MINUTE) };
}

/** Where a drag puts an event: all of it, as long as it was, or its end alone. By wall clock, so a move over a clock change keeps the time of day. */
export function moved(e: CalendarEvent, to: Point, mode: "move" | "resize"): Span {
  const [s, en] = [startMs(e), endMs(e)];
  const at = wallInstant(to.day, inDay(Math.round(to.minutes / SNAP) * SNAP));
  return mode === "move" ? { start: at, end: at + (en - s) } : { start: s, end: Math.max(at, s + SNAP * MINUTE) };
}

/** Each calendar's hue, in the legend's order (the same calendar keeps its colour while the list stays the same). */
const HUES = [262, 152, 28, 205, 330, 85, 0, 180];
export const hueFor = (index: number) => HUES[index % HUES.length]!;
