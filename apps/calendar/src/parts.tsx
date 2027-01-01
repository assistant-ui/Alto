// Small pieces the calendar's views share: times and days in words, an event's colors, a guest's answer.
import { Cancel01Icon, CheckmarkCircle02Icon, Clock01Icon, HelpCircleIcon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { Icon, Tip, type AnyIcon } from "alto-ui/kit";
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

/** What is shown where an event has no title. */
export const NO_TITLE = "(No title)";
/** An event's title, as shown. Other people write it. */
export const titleOf = (e: Pick<CalendarEvent, "summary">) => showMarks(e.summary || NO_TITLE);

/** The calendar's hue stays the same on a block, in the legend and in the calendars menu. */
export const hueStyle = (hue: number | undefined): CSSProperties => ({ ["--h" as string]: hue ?? 262 });

export function Dot({ hue }: { hue: number | undefined }) {
  return <span style={hueStyle(hue)} className="cal-dot" />;
}

const RSVP: Record<Attendee["response"], { icon: AnyIcon; label: string }> = {
  accepted: { icon: CheckmarkCircle02Icon, label: "Going" },
  declined: { icon: Cancel01Icon, label: "Not going" },
  tentative: { icon: HelpCircleIcon, label: "Maybe" },
  none: { icon: Clock01Icon, label: "No answer yet" },
};

export function RsvpMark({ response }: { response: Attendee["response"] }) {
  const r = RSVP[response];
  return (
    <Tip label={r.label}>
      <span role="img" aria-label={r.label} data-response={response}>
        <Icon name={r.icon} />
      </span>
    </Tip>
  );
}
export const rsvpLabel = (r: Attendee["response"]) => RSVP[r].label;
