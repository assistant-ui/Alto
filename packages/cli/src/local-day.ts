/**
 * A date alone (2026-12-29) as the start of that day on this machine, in ms: Date.parse reads one as UTC midnight. NaN
 * for a day that doesn't exist, which Date.parse moves (2027-02-29 to March 1); undefined for any other text.
 */
export function localDay(text: string): number | undefined {
  const day = /^\d{4}-\d{2}-(\d{2})$/.exec(text.trim());
  if (!day) return undefined;
  const at = new Date(`${day[0]}T00:00`);
  return at.getDate() === Number(day[1]) ? at.getTime() : NaN;
}
