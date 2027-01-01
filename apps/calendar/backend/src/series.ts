// Moving a whole series by one of its occurrences: each goes as many days on, to the same new time of day, by the clock of
// the zone the series is in. What can't be moved so without guessing is refused in words.
import { GoogleError } from "../../../shared/google/account";
import type { CalendarEvent } from "./google";
import type { Time } from "./writes";

const DAY_MS = 86_400_000;
const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** An instant's wall clock in `zone`, as if it were UTC's. */
function wallOf(ms: number, zone: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
}
/** The instant that wall clock is at: the first, where there are two; as much later, where the clock skips it. */
function instantOf(wall: number, zone: string): number {
  const readings = [wall - DAY_MS, wall + DAY_MS].map((near) => wall - (wallOf(near, zone) - near));
  const fits = readings.filter((ms) => wallOf(ms, zone) === wall);
  return fits.length ? Math.min(...fits) : readings[0]!;
}

const elsewhere = (why: string) => new GoogleError("refused", `${why} Change it in Google Calendar.`);

/** Where the series goes: the times of its first, and its rules where the day changes. */
export function movedSeries(series: CalendarEvent, rules: string[], { from, to }: { from: Time; to: Time }): { time: Time; recurrence?: string[] } {
  if (from.allDay !== to.allDay || from.allDay !== series.allDay) throw elsewhere("A whole series can’t be turned into all-day events, or back, here.");
  // Single dates left out or added are written at the old time.
  if (rules.some((r) => !r.startsWith("RRULE:"))) throw elsewhere("This series has dates of its own, so it can’t be moved as a whole here.");
  const zone = series.allDay ? "UTC" : (series.timeZone ?? "UTC");
  const wall = (value: string) => wallOf(Date.parse(value), zone);
  const was = wall(series.start);
  const start = was + wall(to.start) - wall(from.start);
  const long = Date.parse(to.end) - Date.parse(to.start);
  const days = Math.floor(start / DAY_MS) - Math.floor(was / DAY_MS);
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const first = series.allDay ? start : instantOf(start, zone);
  const time: Time = series.allDay ? { start: date(start), end: date(start + long), allDay: true } : { start: new Date(first).toISOString(), end: new Date(first + long).toISOString(), allDay: false };
  if (!days) return { time };
  const day = (ms: number) => WEEKDAYS[new Date(ms).getUTCDay()]!;
  const recurrence = rules.map((rule) => {
    if (!/;BY|:BY/.test(rule)) return rule;
    // Once a week on the day it is on: the one rule that says plainly where it goes.
    if (/FREQ=WEEKLY/.test(rule) && new RegExp(`BYDAY=${day(was)}(;|$)`).test(rule) && rule.match(/BY[A-Z]+=/g)!.length === 1) return rule.replace(`BYDAY=${day(was)}`, `BYDAY=${day(start)}`);
    throw elsewhere("This series can’t be moved to another day as a whole here.");
  });
  return { time, recurrence };
}
