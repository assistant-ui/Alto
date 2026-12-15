// How long ago a time was, as every appOS page says it: Intl's words ("5 minutes ago", "yesterday", "last week").

// In English, as the sentences around it are, until appOS's UI itself is localized.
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

/** "5 minutes ago", "yesterday", "last week": how long ago `ms` (a time in ms) was; under a minute, "just now". */
export function ago(ms: number): string {
  const s = Math.round((ms - Date.now()) / 1000);
  const a = Math.abs(s);
  if (a < 45) return "just now";
  const [unit, size] = UNITS.find(([, , below]) => a < below)!;
  return RELATIVE.format(Math.round(s / size) || Math.sign(s), unit);
}
