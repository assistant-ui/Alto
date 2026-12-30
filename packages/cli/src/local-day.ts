/**
 * A date (2026-12-29: the start of that day) or a date and time with no zone (2026-12-29T09:00) on this machine's clock,
 * in ms: Date.parse reads a date alone as UTC midnight. NaN for a day that doesn't exist, which Date.parse moves
 * (2027-02-29 to March 1), and for a time that isn't one (25:00); undefined for any other text.
 */
export function localDay(text: string): number | undefined {
  const typed = /^(\d{4}-\d{2}-(\d{2}))((?:T| +)\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?$/i.exec(text.trim());
  if (!typed) return undefined;
  const day = new Date(`${typed[1]}T00:00`);
  if (day.getDate() !== Number(typed[2])) return NaN;
  return typed[3] ? Date.parse(typed[0]) : day.getTime();
}
