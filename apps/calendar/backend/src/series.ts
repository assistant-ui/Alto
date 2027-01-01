// Moving a whole series by one of its occurrences: each goes as many days on, to the same new time of day, by the clock of
// the zone the series is in, and the series ends with the same one it did. That holds only for rules every part of which is
// known here to go along (movedRule); any other is refused in words, so a part nobody thought of never moves an event wrong.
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

const FREQS = ["DAILY", "WEEKLY", "MONTHLY", "YEARLY"];
/** Parts that name days, which stay true while the day stays. */
const DAYS = ["BYDAY", "BYMONTHDAY", "BYYEARDAY", "BYWEEKNO", "BYMONTH", "BYSETPOS"];
/** In every month, and every year. */
const EVERY_MONTH = 28;

/**
 * A rule of a series whose first went from `was` to `start`, wall clocks both. What is known to go along: how often
 * (FREQ, INTERVAL), how many times (COUNT), how a week is counted (WKST), and the end (UNTIL), which moves as far as the
 * events do. Parts that name days only while the day stays, but for the one weekday of a weekly one. Undefined: not known.
 */
function movedRule(rule: string, was: number, start: number, zone: string, allDay: boolean): string | undefined {
  const parts = new Map<string, string>();
  for (const part of rule.slice("RRULE:".length).split(";")) {
    const [, name, value] = /^([A-Z]+)=([A-Z0-9,+-]+)$/.exec(part) ?? [];
    if (!name || parts.has(name)) return undefined;
    parts.set(name, value!);
  }
  const freq = parts.get("FREQ") ?? "";
  const named = DAYS.filter((name) => parts.has(name));
  if (!FREQS.includes(freq) || [...parts.keys()].some((name) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "WKST", ...DAYS].includes(name))) return undefined;

  const until = parts.get("UNTIL");
  if (until !== undefined) {
    const [, date, time] = /^(\d{8})(?:T(\d{6})Z)?$/.exec(until) ?? [];
    // An all-day series ends on a date, any other at an instant. Written the other way, what it means isn't sure.
    if (!date || !!time === allDay) return undefined;
    const iso = `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6)}T${time ? `${time.slice(0, 2)}:${time.slice(2, 4)}:${time.slice(4)}` : "00:00:00"}Z`;
    const ms = Date.parse(iso);
    // In the hour that a clock change repeats, its wall clock says two times.
    if (!Number.isFinite(ms) || (!allDay && instantOf(wallOf(ms, zone), zone) !== ms)) return undefined;
    const text = (at: number) => new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "");
    parts.set("UNTIL", allDay ? text(ms + start - was).slice(0, 8) : `${text(instantOf(wallOf(ms, zone) + start - was, zone))}Z`);
  }

  if (Math.floor(start / DAY_MS) !== Math.floor(was / DAY_MS)) {
    const [from, to] = [new Date(was), new Date(start)];
    if (freq === "WEEKLY" && named.length === 1 && parts.get("BYDAY") === WEEKDAYS[from.getUTCDay()]) parts.set("BYDAY", WEEKDAYS[to.getUTCDay()]!);
    else if (named.length) return undefined;
    // Months are of different lengths: only from one day to another that all of them have, in the same one, is it the same way for each.
    else if ((freq === "MONTHLY" || freq === "YEARLY") && (from.getUTCFullYear() !== to.getUTCFullYear() || from.getUTCMonth() !== to.getUTCMonth() || Math.max(from.getUTCDate(), to.getUTCDate()) > EVERY_MONTH)) return undefined;
  }
  return `RRULE:${[...parts].map(([name, value]) => `${name}=${value}`).join(";")}`;
}

/** Where the series goes: the times of its first, and its rule, where its start moves. */
export function movedSeries(series: CalendarEvent, { from, to }: { from: Time; to: Time }): { time: Time; rule?: (rules: string[]) => string[] } {
  if (from.allDay !== to.allDay || from.allDay !== series.allDay) throw elsewhere("A whole series can’t be turned into all-day events, or back, here.");
  const zone = series.allDay ? "UTC" : series.timeZone;
  if (!zone) throw elsewhere("This series doesn’t say which time zone it is in, so it can’t be moved as a whole here.");
  const wall = (value: string) => wallOf(Date.parse(value), zone);
  const was = wall(series.start);
  const start = was + wall(to.start) - wall(from.start);
  const long = Date.parse(to.end) - Date.parse(to.start);
  const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const first = series.allDay ? start : instantOf(start, zone);
  // The clock skips that hour on the first day, and every one after it would go along with where that one lands.
  if (!series.allDay && start !== was && wallOf(first, zone) !== start) throw elsewhere("A clock change skips that hour on the first day of this series, so it can’t be moved as a whole here.");
  const time: Time = series.allDay ? { start: date(start), end: date(start + long), allDay: true } : { start: new Date(first).toISOString(), end: new Date(first + long).toISOString(), allDay: false };
  if (start === was) return { time };
  return {
    time,
    rule(rules) {
      // Single dates left out or added are written at the old time, and a second rule may share dates with the first.
      const moved = rules.length === 1 && rules[0]!.startsWith("RRULE:") ? movedRule(rules[0]!, was, start, zone, series.allDay) : undefined;
      if (!moved) throw elsewhere("How this series repeats can’t be moved as a whole here.");
      return [moved];
    },
  };
}
