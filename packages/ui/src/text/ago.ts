// How long ago a time was, as every Alto page says it: Intl's words ("5 minutes ago", "yesterday", "last week").

// In English, as the sentences around it are, until Alto's UI itself is localized.
let relative: Intl.RelativeTimeFormat | undefined;

/** Each unit, its length in seconds, and the length below which it is the one used. */
const UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 3600],
  ["hour", 3600, 86400],
  ["day", 86400, 7 * 86400],
  ["week", 7 * 86400, 30 * 86400],
  ["month", 30 * 86400, 365 * 86400],
  ["year", 365 * 86400, Infinity],
];

/** How many calendar days before `now` a time is: 0 for today. Rounded, as a day the clocks change on has 23 or 25 hours. */
export const daysAgo = (at: number, now: number) => Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86400_000);

let day: Intl.DateTimeFormat | undefined;
/** The same in a few letters, where there is little room: "5m ago", "3d ago", and the day itself after a week. */
export function agoShort(ms: number): string {
  const now = Date.now();
  const s = (now - ms) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  // In a day of 25 hours, something 24 hours ago can be today's.
  if (s < 7 * 86400) return daysAgo(ms, now) ? `${daysAgo(ms, now)}d ago` : "today";
  return (day ??= new Intl.DateTimeFormat(undefined, { dateStyle: "medium" })).format(ms);
}

/** "5 minutes ago", "yesterday", "last week": how long ago `ms` (a time in ms) was; under 45 seconds, "just now". Days are counted by the calendar here. */
export function ago(ms: number): string {
  const now = Date.now();
  const s = Math.round((ms - now) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [unit, size] = UNITS.find(([, , below]) => a < below)!;
  relative ??= new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (unit === "day") return relative.format(-daysAgo(ms, now), unit);
  return relative.format(Math.round(s / size) || Math.sign(s), unit);
}
