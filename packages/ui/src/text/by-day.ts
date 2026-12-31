/** The local day of a timestamp, with the year when it falls outside this one. */
export function dayOf(at: number, now = Date.now()): string {
  const date = new Date(at);
  const today = new Date(now);
  const day = date.setHours(0, 0, 0, 0);
  if (day === today.setHours(0, 0, 0, 0)) return "Today";
  const year = today.getFullYear();
  const yesterday = new Date(year, today.getMonth(), today.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== year && { year: "numeric" }),
  });
}

/** Today, said to a model, which can't tell: the day here, where the person is. */
export const todayIs = () => `Today is ${new Date().toLocaleDateString("en", { dateStyle: "full" })}, where the person is.`;

export type DayGroup<T> = { day: number; label: string; items: T[] };

/** Group by local midnight, newest first. Only the heading depends on the locale. */
export function byDay<T>(items: readonly T[], at: (item: T) => number): DayGroup<T>[] {
  const now = Date.now();
  const days = new Map<number, T[]>();
  for (const item of [...items].sort((a, b) => at(b) - at(a))) {
    const day = new Date(at(item)).setHours(0, 0, 0, 0);
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
  }
  return Array.from(days, ([day, items]) => ({ day, label: dayOf(day, now), items }));
}
