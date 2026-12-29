// What's new, day by day, as the page (pages/whats-new.tsx) and Alto's menu (shell/header/header-menus.tsx) read it. It
// changes without a release of Alto: files in a bucket, which the worker hands to anyone (worker.ts whatsNewFile).
// index.json names the days, newest first; <day>.json is one of them; feed.xml is for feed readers.

/** The page's address, and the folder its files are in. */
export const WHATS_NEW_PATH = "/whats-new";

/** A day in the index: its themes' names, each with the page of Alto where it is, if it has one. `updated`: when it was last written. */
export interface DayListed {
  day: string;
  updated: string;
  themes: { title: string; href?: string }[];
}
/** A day: its summary by theme, then every change by the place it is in, each at its time (Pacific, "16:05"). `more`: how many changes aren't told. `final`: the day is over. */
export interface Day {
  day: string;
  title: string;
  themes: { title: string; text: string; link?: { label: string; href: string } }[];
  changes: { place: string; lines: { at: string; text: string }[] }[];
  more: number;
  final: boolean;
  updated: string;
}

async function read<T>(file: string): Promise<T> {
  const res = await fetch(`${WHATS_NEW_PATH}/${file}.json`, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error("Couldn't load what's new.");
  return (await res.json()) as T;
}
/** The days there are, newest first. */
export const listDays = async () => (await read<{ days: DayListed[] }>("index")).days;
/** One day; null for one that was taken back since the index was read. */
export const readDay = async (day: string) => {
  const d = await read<Day | { gone: true }>(day);
  return "gone" in d ? null : d;
};

/** `day` in words, the same day for everybody: "Tuesday, December 29", or "Dec 29". */
export const dayName = (day: string, short?: boolean) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", ...(short ? { month: "short", day: "numeric" } : { weekday: "long", month: "long", day: "numeric" }) });
