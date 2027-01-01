// The panel's form, for a new event and for one that is changed. What was typed stays in it until it is saved, or the person
// gives it up: a change that couldn't be made says why over its button.
import { Cancel01Icon } from "@hugeicons/core-free-icons";
import { ChoiceField, DatePicker, ErrorLine, Field, IconButton, Label, Switch, TextField } from "alto-ui/kit";
import { composing } from "alto-ui/keys";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { CalendarEvent, Change, SavedNotes, Time } from "../backend/src/index";
import { isFormatted } from "../shared/words";
import { addDays, dayOf, dayStart, daySpan, endMs, startMs, wallInstant, wallMinutes, type DayKey, type Span } from "./calendar";
import { Dot, otherZone } from "./parts";
import type { CalendarInfo } from "./use-calendar";

/** The times as the fields have them, on this device's clock. `endDay`: an all-day event's last day. */
type Times = { day: DayKey; from: string; endDay: DayKey; to: string; allDay: boolean };
export type Typed = { summary: string; location: string; description: SavedNotes; time: Time; guests: string[]; /** Where a new one goes: undefined, where the one picked (`key`) can't take it any more. */ calendar: CalendarInfo | undefined; key?: string };

const pad2 = (n: number) => String(n).padStart(2, "0");
const clockOf = (ms: number) => `${pad2(Math.floor(wallMinutes(ms) / 60))}:${pad2(wallMinutes(ms) % 60)}`;
const minutesOf = (clock: string) => {
  const [h, m] = clock.split(":").map(Number);
  return h! * 60 + m!;
};

const timesOf = ({ start, end }: Span): Times => ({ day: dayOf(start), from: clockOf(start), endDay: dayOf(end), to: clockOf(end), allDay: false });
function timesOfEvent(e: CalendarEvent): Times {
  if (!e.allDay) return timesOf({ start: startMs(e), end: endMs(e) });
  const { first, last } = daySpan(e);
  return { day: first, from: "09:00", endDay: last, to: "10:00", allDay: true };
}
const spanOf = (t: Times): Span => (t.allDay ? { start: dayStart(t.day), end: dayStart(addDays(t.endDay, 1)) } : { start: wallInstant(t.day, minutesOf(t.from)), end: wallInstant(t.endDay, minutesOf(t.to)) });
export const timeOf = ({ start, end }: Span, allDay: boolean): Time =>
  allDay ? { start: dayOf(start), end: dayOf(end), allDay } : { start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay };
/** A new start, and the end as far from it as it was. */
function startAt(t: Times, to: Partial<Pick<Times, "day" | "from">>): Times {
  const was = spanOf(t);
  const next = { ...t, ...to };
  if (t.allDay) return { ...next, endDay: dayOf(spanOf({ ...next, endDay: next.day }).start + (was.end - was.start) - 43_200_000) };
  const end = spanOf(next).start + Math.max(was.end - was.start, 0);
  return { ...next, endDay: dayOf(end), to: clockOf(end) };
}

/** A saved text as its field has it, which has its own line breaks, or none. What a field makes of a text nobody touched is no change. */
const inField = (saved: string | undefined, lines = false) => (saved ?? "").replace(/\r\n?|\n/g, lines ? "\n" : "").trim();

/** What the person changed of an event, and only that. */
export function changeOf(e: CalendarEvent, typed: Typed, timeZone: string): Change {
  const { time } = typed;
  const sameTime = time.allDay === e.allDay && Date.parse(time.start) === Date.parse(e.start) && Date.parse(time.end) === Date.parse(e.end);
  return {
    ...(typed.summary !== inField(e.summary) && { summary: typed.summary }),
    ...(typed.location !== inField(e.location) && { location: typed.location }),
    ...(!isFormatted(e.description) && typed.description !== inField(e.description, true) && { description: typed.description }),
    ...(!sameTime && { time: { ...time, ...(timeZone && { timeZone }) } }),
  };
}

export function EventForm({ event, span, allDay, zone, calendars = [], busy, problem, onSpan, onDirty, onSave, onClose }: {
  /** The one that is changed. Without it, a new one. */
  event?: CalendarEvent;
  /** Where a new one was drawn on the grid, and whether as a whole day. */
  span?: Span;
  allDay?: boolean;
  zone: string;
  /** Those a new one can go in. */
  calendars?: CalendarInfo[];
  busy: boolean;
  /** Why it couldn't be saved. */
  problem?: ReactNode;
  /** The times as they are typed. */
  onSpan: (span: Span, allDay: boolean) => void;
  /** Something was typed that isn't saved. */
  onDirty: (dirty: boolean) => void;
  onSave: (typed: Typed) => void;
  onClose: () => void;
}) {
  const first = () => ({
    summary: inField(event?.summary),
    location: inField(event?.location),
    description: inField(event?.description, true),
    guests: "",
    times: event ? timesOfEvent(event) : { ...timesOf(span!), ...(allDay && { from: "09:00", to: "10:00", endDay: dayOf(span!.end - 1), allDay }) },
  });
  const [form, setForm] = useState(first);
  const [key, setKey] = useState(calendars.find((c) => c.main)?.key ?? calendars[0]?.key);
  const set = (to: Partial<typeof form>) => {
    setForm({ ...form, ...to });
    onDirty(true);
  };
  const setTimes = (times: Times) => {
    set({ times });
    onSpan(spanOf(times), times.allDay);
  };
  // Drawn somewhere else on the grid while the form is open, it goes there.
  useEffect(() => {
    if (span && (spanOf(form.times).start !== span.start || spanOf(form.times).end !== span.end || form.times.allDay !== !!allDay)) setForm((f) => ({ ...f, times: first().times }));
  }, [span?.start, span?.end, allDay]);

  const { times } = form;
  const calendar = calendars.find((c) => c.key === key);
  const backwards = spanOf(times).end < spanOf(times).start || (times.allDay && times.endDay < times.day);
  const guests = form.guests.split(/[\s,;]+/).filter(Boolean);
  const wrong = guests.find((g) => !/^[^\s@<>]+@[^\s@<>]+$/.test(g));
  const [tries, setTries] = useState(0);
  const other = event && otherZone(event, zone);
  const switchId = useId();
  const save = () => {
    if (busy || backwards) return;
    if (wrong) return setTries(tries + 1);
    onSave({ summary: form.summary.trim(), location: form.location.trim(), description: form.description.trim() as SavedNotes, time: timeOf(spanOf(times), times.allDay), guests: [...new Set(guests.map((g) => g.toLowerCase()))], calendar, key: event?.calendar ?? key });
  };
  const time = (label: string, value: string, onChange: (value: string) => void) => (
    <label className="field cal-clock">
      <input type="time" aria-label={label} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  );
  return (
    <form
      className="cal-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      // A press of Enter that ends a word of an input method is no Save.
      onKeyDown={(e) => e.key === "Enter" && composing(e) && e.preventDefault()}
    >
      <header>
        <span>{event ? "Change event" : "New event"}</span>
        <div className="pill">
          <IconButton icon={Cancel01Icon} label="Close" onClick={onClose} />
        </div>
      </header>
      <div className="cal-details">
        <TextField autoFocus label="Title" placeholder="Title" value={form.summary} maxLength={1024} onChange={(e) => set({ summary: e.target.value })} />
        <div className="cal-times">
          <Field label="Starts">
            <div className="cal-when">
              <DatePicker label="First day" value={times.day} onChange={(day) => day && setTimes(startAt(times, { day }))} />
              {!times.allDay && time("Start time", times.from, (from) => setTimes(startAt(times, { from })))}
            </div>
          </Field>
          <Field label="Ends" error={backwards ? "It ends before it starts." : undefined}>
            <div className="cal-when">
              <DatePicker label="Last day" value={times.endDay} onChange={(endDay) => endDay && setTimes({ ...times, endDay })} />
              {!times.allDay && time("End time", times.to, (to) => setTimes({ ...times, to }))}
            </div>
          </Field>
          {other && !times.allDay && <p className="cal-hint">Made in another time zone: {other} there. The times here are this device’s.</p>}
          <div className="cal-switch-line">
            <Label htmlFor={switchId}>All day</Label>
            <Switch label="All day" on={times.allDay} onChange={(allDay) => setTimes({ ...times, allDay, endDay: !allDay && times.endDay === times.day && minutesOf(times.to) <= minutesOf(times.from) ? addDays(times.day, 1) : times.endDay })} />
          </div>
        </div>
        {!event && calendars.length > (calendar ? 1 : 0) && (
          <Field label="Calendar">
            <ChoiceField value={key} options={calendars.map((c) => ({ value: c.key, label: c.main || calendars.every((o) => o.account === c.account) ? c.label : `${c.label} (${c.account})`, media: <Dot hue={c.hue} /> }))} onChange={(to) => (setKey(to), onDirty(true))} />
          </Field>
        )}
        {!event && <TextField label="Guests" placeholder="Guests’ email addresses" autoComplete="off" value={form.guests} error={tries && wrong ? `“${wrong}” isn’t an email address.` : undefined} tries={tries} onChange={(e) => set({ guests: e.target.value })} />}
        <TextField label="Place" placeholder="Place or link" value={form.location} maxLength={1024} onChange={(e) => set({ location: e.target.value })} />
        {isFormatted(event?.description) ? (
          <p className="cal-hint">Its notes are formatted, and stay as they are. Change them in Google Calendar.</p>
        ) : (
          <label className="field">
            <textarea aria-label="Notes" placeholder="Notes" value={form.description} maxLength={8192} onChange={(e) => set({ description: e.target.value })} />
          </label>
        )}
      </div>
      <footer>
        {problem && <ErrorLine>{problem}</ErrorLine>}
        <div>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="solid-btn" disabled={busy || backwards}>
            {busy ? "Saving…" : event ? "Save" : guests.length ? "Invite…" : "Add event"}
          </button>
        </div>
      </footer>
    </form>
  );
}
