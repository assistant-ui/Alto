// One change a person asks for, from any place on the page, as it goes from there to Google: what it does, who hears of it,
// and the words for it. calendar-view.tsx asks first where this says so, and use-changes.ts carries it out.
import type { Answer, CalendarEvent, Change, NewEvent } from "../backend/src/index";
import { showMarks } from "alto-ui/hidden-marks";
import type { Sending } from "./ask-first";
import { clockRange, dayLabel, NO_TITLE, titleOf, whenOf } from "./parts";
import type { CalendarInfo } from "./use-calendar";

/** `before`: how a new one was asked for already, with no answer. */
type Act = { do: "create"; make: NewEvent; before: NewEvent[] } | { do: "change"; to: Change } | { do: "answer"; answer: Answer; off: boolean } | { do: "remove" };
/** `event`: as it was seen; a new one, as it will be. `series`: that is the whole of it, and `one` the occurrence the person had before them; `single`: what was asked for, of that one. `form`: it comes from the panel's form, which keeps what was typed until it is done. */
export type Plan = { calendar: CalendarInfo; event: CalendarEvent; series?: { one: CalendarEvent }; single?: Plan; form?: true; act: Act };

const ANSWERS: Record<Answer, string> = { accepted: "going", tentative: "maybe", declined: "not going" };
type Who = { name?: string; email: string };

/** The guests, but for the person: who hears of a change to their own event, and of one to a series, those on single ones of it too. */
const guestsOf = (e: CalendarEvent): Who[] => [...(e.attendees ?? []).filter((a) => !a.self && !a.organizer), ...(e.alsoOn ?? [])].flatMap((a) => (a.email ? [{ name: a.name, email: a.email.toLowerCase() }] : []));

/** Who hears of it. */
export function hearers({ event, act }: Plan): Who[] {
  if (act.do === "answer") return event.organizer?.email && event.response !== act.answer ? [{ name: event.organizer.name, email: event.organizer.email.toLowerCase() }] : [];
  // An invitation already declined goes unheard.
  return event.organizer ? [] : guestsOf(event);
}

/** A series' own times are its first's: a move of one occurrence is one of all. */
export function ofSeries(plan: Plan, series: CalendarEvent): Plan {
  const { act, event: one } = plan;
  const time = act.do === "change" ? act.to.time : undefined;
  if (act.do !== "change" || !time) return { ...plan, event: series, series: { one } };
  const { time: _, ...words } = act.to;
  const iso = (value: string) => (one.allDay ? value : new Date(value).toISOString());
  return { ...plan, event: series, series: { one }, act: { do: "change", to: { ...words, move: { from: { start: iso(one.start), end: iso(one.end), allDay: one.allDay }, to: { start: time.start, end: time.end, allDay: time.allDay } } } } };
}

/** A change's words: done, and not done. */
export function wordsOf({ act, series, event }: Plan, over: CalendarEvent | null): [done: string, failed: string] {
  const it = series ? "Series" : "Event";
  if (act.do === "create") return [event.attendees?.length ? "Invitation sent" : "Event added", "Couldn’t add this event"];
  if (act.do === "remove") return [`${it} deleted`, `Couldn’t delete this ${it.toLowerCase()}`];
  if (act.do === "answer") return [act.off ? (over ? "Declined, but it stayed on your calendar" : "Declined and taken off") : `Answered: ${ANSWERS[act.answer]}`, "Couldn’t send your answer"];
  const times = act.to.time ?? act.to.move;
  return [times && Object.keys(act.to).length === 1 ? act.to.time && Date.parse(act.to.time.start) === Date.parse(event.start) && !act.to.time.allDay ? "Event’s end moved" : `${it} moved` : `${it} changed`, `Couldn’t change this ${it.toLowerCase()}`];
}

const MAY_COME_BACK = "Single ones that were moved or deleted may come back as the others are.";

const when = (e: CalendarEvent, zone: string) => whenOf(e, zone).join(" · ");
const atTime = (e: CalendarEvent, t: { start: string; end: string; allDay: boolean }, zone: string) => when({ ...e, ...t }, zone);

export function sendingOf(plan: Plan, zone: string): Sending {
  const { event, series, act, calendar } = plan;
  const people = hearers(plan);
  const title = `“${titleOf(event)}”`;
  const seen = series?.one ?? event;
  const each = people.length === 1 ? "Your guest gets" : "Each guest gets";
  const some = act.do !== "answer" && event.alsoOn?.length ? `Only on single ones: ${event.alsoOn.map((p) => showMarks(p.name ?? p.email ?? "")).join(", ")}.` : "";
  const common = { people, ...(some && { note: some }), ...(seen.series && { all: !!series }) };
  if (act.do === "create") return { ...common, title: `Invite to ${title}?`, what: `${each} an invitation from ${calendar.account}.`, lines: [{ now: when(event, zone) }, ...(event.location ? [{ now: event.location }] : [])] };
  if (act.do === "remove") return { ...common, title: `Cancel ${title}?`, what: `${each} a cancellation from ${calendar.account}.`, lines: [{ now: series ? "Every one of the series" : when(event, zone) }] };
  if (act.do === "answer") return { ...common, title: act.off ? `Decline ${title} and take it off?` : `Say “${ANSWERS[act.answer]}” to ${title}?`, what: "Who organizes it is told your answer.", lines: [{ now: series ? "Every one of the series" : when(event, zone) }] };
  const { to } = act;
  const line = (was: string | undefined, now: string | undefined, none: string) => (now === undefined ? [] : [{ was: was || none, now: now || none }]);
  const time = to.time ?? to.move?.to;
  return {
    ...common,
    title: `Change ${title}?`,
    what: `${each} the change from ${calendar.account}.`,
    lines: [
      ...(time ? [{ was: when(seen, zone), now: atTime(seen, time, zone) }] : []),
      ...line(event.summary, to.summary, NO_TITLE),
      ...line(event.location, to.location, "No place"),
      ...(to.description === undefined ? [] : [{ now: to.description ? `New notes: ${to.description.length > 200 ? `${to.description.slice(0, 200)}…` : to.description}` : "The notes go" }]),
    ],
    ...(to.move && { note: `The others move along. ${MAY_COME_BACK} ${some}`.trim() }),
  };
}

/** The question of an event that repeats and nobody else is on. */
export function whichOf({ event, act }: Plan): { title: string; note?: string } {
  const title = `“${titleOf(event)}”`;
  if (act.do === "remove") return { title: `Delete ${title}?`, note: "It repeats." };
  return { title: `Change ${title}?`, note: act.do === "change" && act.to.time ? `It repeats. If all of them move: ${MAY_COME_BACK[0]!.toLowerCase()}${MAY_COME_BACK.slice(1)}` : "It repeats." };
}

/** An event in one line, for one that became something else meanwhile. */
export const inShort = (e: CalendarEvent, zone: string) => `“${titleOf(e)}”, ${dayLabel(Date.parse(e.start), e.allDay ? "UTC" : zone, { weekday: "short", month: "short", day: "numeric" })}${e.allDay ? "" : `, ${clockRange(Date.parse(e.start), Date.parse(e.end), zone)}`}`;

/** What somebody else wrote meanwhile and the same change would write over, where the event's one line doesn't show it. */
export function overwrites({ event, act }: Plan, now: CalendarEvent): string {
  if (act.do !== "change") return "";
  const theirs = [act.to.location !== undefined && (now.location ?? "") !== (event.location ?? "") && "place", act.to.description !== undefined && (now.description ?? "") !== (event.description ?? "") && "notes"].filter(Boolean);
  return theirs.length ? `Its ${theirs.join(" and ")} changed too, and yours would replace what is there now. ` : "";
}
