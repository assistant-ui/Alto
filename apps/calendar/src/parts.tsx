// Small pieces the calendar's views share: times and days in words, an event's colors, a guest's answer.
import { cn } from "alto-ui/cn";
import { showMarks } from "alto-ui/hidden-marks";
import { Check, CircleHelp, Clock, X } from "lucide-react";
import type { CSSProperties } from "react";
import type { Attendee, CalendarEvent } from "../backend/src/index";
import { daySpan, dayStart, endMs, isZone, startMs, zoneKey, type DayKey } from "./calendar";

/** One formatter per zone and options, made once: making one costs far more than using it (a week draws hundreds of labels). */
const formats = new Map<string, Intl.DateTimeFormat>();
const fmt = (zone: string, o: Intl.DateTimeFormatOptions) => {
  const key = `${zoneKey(zone)}\0${JSON.stringify(o)}`;
  let f = formats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(undefined, zone ? { timeZone: zone, ...o } : o);
    formats.set(key, f);
  }
  return f;
};
const parts = (ms: number, zone: string) => fmt(zone, { hour: "numeric", minute: "2-digit" }).formatToParts(ms);

/** "9:30 AM", or as the person's language has it. */
export const clock = (ms: number, zone: string) => parts(ms, zone).map((p) => p.value).join("");

/** "9:00 – 9:30 AM", "11:30 AM – 1:00 PM": the first AM or PM only where it isn't the second's. */
export function clockRange(start: number, end: number, zone: string) {
  const from = parts(start, zone);
  const half = from.at(-1)!;
  const once = half.type === "dayPeriod" && parts(end, zone).at(-1)!.value === half.value;
  return `${once ? from.slice(0, -1).map((p) => p.value).join("").trim() : clock(start, zone)} – ${clock(end, zone)}`;
}

/** An hour's label in the grid's gutter: "9 AM". */
export const hourLabel = (h: number) => fmt("UTC", { hour: "numeric" }).format(h * 3_600_000);

export const dayLabel = (ms: number, zone: string, o: Intl.DateTimeFormatOptions) => fmt(zone, o).format(ms);

/** The zone's short name at an instant: "PDT", "GMT+1". */
export const zoneName = (ms: number, zone: string) => fmt(zone, { timeZoneName: "short" }).formatToParts(ms).find((p) => p.type === "timeZoneName")?.value ?? zone;

/** A timed event's hours in the list of `day`, one of its days: one that goes on past midnight says until which day. */
export function hoursOn(e: CalendarEvent, day: DayKey, zone: string) {
  const [s, en] = [startMs(e), endMs(e)];
  const { first, last } = daySpan(e);
  if (first === last) return clockRange(s, en, zone);
  const end = day === last ? clock(en, zone) : `${dayLabel(en, zone, { month: "short", day: "numeric" })}, ${clock(en, zone)}`;
  return day === first ? `${clock(s, zone)} – ${end}` : `Until ${end}`;
}

/** When an event is, on the two lines of its panel: both of its days, where it has more than one. */
export function whenOf(e: CalendarEvent, zone: string): [string, string] {
  const long = (ms: number) => dayLabel(ms, zone, { weekday: "long", month: "long", day: "numeric" });
  const [s, en] = [startMs(e), endMs(e)];
  const { first, last } = daySpan(e);
  if (e.allDay) return [first === last ? long(s) : `${long(s)} – ${long(dayStart(last))}`, "All day"];
  return first === last ? [long(s), clockRange(s, en, zone)] : [`${long(s)}, ${clock(s, zone)} –`, `${long(en)}, ${clock(en, zone)}`];
}

/** When an event made in another zone happens there ("5:00 – 5:30 PM GMT"), or null where that is the time here anyway. */
export function otherZone(e: CalendarEvent, zone: string) {
  if (e.allDay || !isZone(e.timeZone) || e.timeZone === zone) return null;
  const s = startMs(e);
  const en = endMs(e);
  if (clockRange(s, en, e.timeZone) === clockRange(s, en, zone)) return null;
  return `${clockRange(s, en, e.timeZone)} ${zoneName(s, e.timeZone)}`;
}

/** An event's title, as shown. Other people write it. */
export const titleOf = (e: CalendarEvent) => showMarks(e.summary);

/** An event's color: its calendar's hue, as a custom property the classes below read. */
export const hueStyle = (hue: number | undefined): CSSProperties => ({ ["--h" as string]: hue ?? 262 });

/**
 * The event block's look: a soft fill in its calendar's color with a darker edge. One the person hasn't said yes to is an
 * outline only, and one they declined is faded and struck through.
 */
export function eventTone(e: CalendarEvent) {
  const pending = e.response === "none" || e.response === "tentative";
  return cn(
    "border-l-[3px] border-[oklch(0.62_0.16_var(--h))] text-[oklch(0.32_0.08_var(--h))] dark:border-[oklch(0.7_0.14_var(--h))] dark:text-[oklch(0.94_0.03_var(--h))]",
    pending
      ? "bg-background ring-1 ring-inset ring-[oklch(0.62_0.16_var(--h)/0.55)] dark:bg-card dark:ring-[oklch(0.7_0.14_var(--h)/0.5)]"
      : "bg-[oklch(0.94_0.04_var(--h))] dark:bg-[oklch(0.33_0.06_var(--h))]",
    e.response === "declined" && "opacity-55 line-through",
  );
}

/** A dot in a calendar's color (the legend, the agenda). */
export function Dot({ hue, className }: { hue: number | undefined; className?: string }) {
  return <span style={hueStyle(hue)} className={cn("inline-block size-2.5 shrink-0 rounded-full bg-[oklch(0.62_0.16_var(--h))] dark:bg-[oklch(0.7_0.14_var(--h))]", className)} />;
}

const RSVP: Record<Attendee["response"], { icon: typeof Check; label: string; tone: string }> = {
  accepted: { icon: Check, label: "Going", tone: "text-emerald-600 dark:text-emerald-400" },
  declined: { icon: X, label: "Not going", tone: "text-rose-600 dark:text-rose-400" },
  tentative: { icon: CircleHelp, label: "Maybe", tone: "text-amber-600 dark:text-amber-400" },
  none: { icon: Clock, label: "No answer yet", tone: "text-muted-foreground" },
};

export function RsvpMark({ response }: { response: Attendee["response"] }) {
  const r = RSVP[response];
  return (
    <span role="img" title={r.label} aria-label={r.label} className={cn("inline-flex", r.tone)}>
      <r.icon className="size-3.5" />
    </span>
  );
}
export const rsvpLabel = (r: Attendee["response"]) => RSVP[r].label;
