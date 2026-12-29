// How long ago a time was, as every Alto page says it: Intl's words ("5 minutes ago", "yesterday", "last week").

// In English, as the sentences around it are, until Alto's UI itself is localized.
const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** Each unit, its length in seconds, and the length below which it is the one used. */
const UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ["minute", 60, 3600],
  ["hour", 3600, 86400],
  ["day", 86400, 7 * 86400],
  ["week", 7 * 86400, 30 * 86400],
  ["month", 30 * 86400, 365 * 86400],
  ["year", 365 * 86400, Infinity],
];

const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
/** The same in a few letters, where there is little room: "5m ago", "3d ago", and the day itself after a week. */
export function agoShort(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`;
  return DAY.format(ms);
}

/** "5 minutes ago", "yesterday", "last week": how long ago `ms` (a time in ms) was; under a minute, "just now". */
export function ago(ms: number): string {
  const s = Math.round((ms - Date.now()) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [unit, size] = UNITS.find(([, , below]) => a < below)!;
  return RELATIVE.format(Math.round(s / size) || Math.sign(s), unit);
}
