import type { DayEvent } from "../backend/src/index";

export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};
/** Local midnight `days` days after `d`'s: by calendar date, so a day of 23 or 25 hours (a clock change) counts as one. */
export const daysAfter = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** A date as written (2026-01-10), at its local midnight. */
export const localDate = (key: string) => {
  const [y, m, d] = key.slice(0, 10).split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
};
export const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const date = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** A row on a single day only needs times unless it crosses midnight. An all-day end is exclusive. */
export function when(e: DayEvent, withDate = true) {
  const { start, end } = interval(e);
  const first = new Date(start);
  const last = new Date(e.allDay ? end - 1 : end);
  if (dayKey(first) !== dayKey(last)) {
    return e.allDay ? `${date(first)} – ${date(last)}` : `${date(first)}, ${time(e.start)} – ${date(last)}, ${time(e.end)}`;
  }
  const hours = e.allDay ? "All day" : `${time(e.start)} – ${time(e.end)}`;
  const day = withDate && first.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
  return day ? `${day} · ${hours}` : hours;
}

export const hour = 60 * 60_000;

/** Calendar dates stay local. A timed event ending exactly at midnight belongs to the preceding day. */
export function interval(e: DayEvent) {
  const at = (value: string) => e.allDay ? localDate(value).getTime() : Date.parse(value);
  return { start: at(e.start), end: at(e.end) };
}

export function daysOf(event: DayEvent) {
  const { start, end } = interval(event);
  const first = daysAfter(new Date(start), 0).getTime();
  const after = daysAfter(new Date(end - 1), 1).getTime();
  return { first, after: Math.min(after, first + 48 * hour), partial: after - first > 48 * hour };
}
