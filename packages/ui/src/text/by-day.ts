/** A local calendar day, with the year when it falls outside this one. */
function dayOf(day: number, today: Date): string {
  if (day === today.getTime()) return "Today";
  const year = today.getFullYear();
  const yesterday = new Date(year, today.getMonth(), today.getDate() - 1);
  if (day === yesterday.getTime()) return "Yesterday";
  const date = new Date(day);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== year && { year: "numeric" }),
  });
}

export type DayGroup<T> = { day: number; label: string; items: T[] };

/** Group by local midnight, newest first. Only the heading depends on the locale. */
export function byDay<T>(items: readonly T[], at: (item: T) => number): DayGroup<T>[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = new Map<number, T[]>();
  for (const item of [...items].sort((a, b) => at(b) - at(a))) {
    const day = new Date(at(item)).setHours(0, 0, 0, 0);
    const group = days.get(day);
    if (group) group.push(item);
    else days.set(day, [item]);
  }
  return Array.from(days, ([day, items]) => ({ day, label: dayOf(day, today), items }));
}
