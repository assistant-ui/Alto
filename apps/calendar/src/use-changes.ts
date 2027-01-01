// Changing events from the page (the backend's create, change, remove and restore): what is asked is drawn at once, goes
// back where it was when it couldn't be done, and can be taken back (the toast's Undo, ⌘Z; ⇧⌘Z does it again) as long as
// the page is open. What guests were told can't.
import type { LiveWorker } from "@alto-os/sdk";
import { composing, shortcutKey } from "alto-ui/keys";
import type { Toast } from "alto-ui/kit/toasts";
import { useEffect, useRef, useState } from "react";
import { callDirect } from "../../shared/direct";
import type { CalendarEvent, Change, NewEvent, Outcome } from "../backend/src/index";
import type { CalendarInfo, useCalendar } from "./use-calendar";

/** Something that was done. `undo` does the opposite, which can be undone in its turn. */
type Done = { label: string; undo?: () => Promise<Made> };
/** How it went, and where it was done, that. */
export type Made = { outcome: Outcome; done?: Done };

const SHOWN_MS = 8000;
const TOLD = "The guests were told, so this can’t be undone.";

/** What puts back what `change` changes of `was`. An event's missing title is none. */
const opposite = (was: CalendarEvent, change: Change): Change => ({
  ...(change.summary !== undefined && { summary: was.summary === "(No title)" ? "" : was.summary }),
  ...(change.location !== undefined && { location: was.location ?? "" }),
  ...(change.description !== undefined && { description: was.description ?? "" }),
  ...(change.time && { time: { start: was.allDay ? was.start : new Date(was.start).toISOString(), end: was.allDay ? was.end : new Date(was.end).toISOString(), allDay: was.allDay, timeZone: was.timeZone } }),
});

const changedTo = (e: CalendarEvent, { time, ...words }: Change): CalendarEvent => ({ ...e, ...words, ...(time && { start: time.start, end: time.end, allDay: time.allDay }), summary: words.summary === undefined ? e.summary : words.summary || "(No title)" });

export function useChanges(worker: LiveWorker, draw: ReturnType<typeof useCalendar>["draw"]) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const close = (id: number) => setToasts((all) => all.filter((t) => t.id !== id));
  /** One at a time: the last thing that happened. */
  const say = (toast: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts([{ id, ...toast }]);
    if (!toast.problem) setTimeout(() => close(id), SHOWN_MS);
  };

  const ask = async (method: string, calendar: CalendarInfo, ...args: unknown[]): Promise<Outcome> => {
    if (!navigator.onLine) return { not: "refused", text: "You’re offline, so nothing was changed." };
    try {
      return await callDirect<Outcome>(worker, method, calendar.account, calendar.id, ...args);
    } catch (e) {
      // The browser's own words for a connection that broke are none for a person.
      if (e instanceof TypeError) return { not: "unclear", text: "The connection broke off, so it isn’t clear whether this was saved. Try again: it won’t be done twice." };
      return { not: "refused", text: e instanceof Error ? e.message : String(e) };
    }
  };

  /** Draws what is asked for, asks, and draws what came of it. */
  const run = async (calendar: CalendarInfo, id: string, now: CalendarEvent | null, call: () => Promise<Outcome>, done: (event: CalendarEvent | null) => Done): Promise<Made> => {
    const over = draw(calendar, id, now);
    const outcome = await call();
    if ("not" in outcome) {
      over(outcome.not === "changed" ? outcome.event : outcome.not === "gone" ? null : undefined);
      return { outcome };
    }
    over(outcome.event);
    return { outcome, done: done(outcome.event) };
  };

  /** Each answers how it went. `tell`: the guests who hear of it, whom the person said yes to. */
  const remove = (calendar: CalendarInfo, seen: CalendarEvent, tell: string[] = [], label = "Event deleted"): Promise<Made> =>
    run(calendar, seen.id, null, () => ask("remove", calendar, sent(seen, calendar), tell), () => ({ label, ...(!tell.length && { undo: () => restore(calendar, seen) }) }));
  const restore = (calendar: CalendarInfo, was: CalendarEvent): Promise<Made> =>
    run(calendar, was.id, was, () => ask("restore", calendar, was.id), (event) => ({ label: "Event brought back", undo: () => remove(calendar, event ?? was) }));
  const change = (calendar: CalendarInfo, seen: CalendarEvent, to: Change, tell: string[] = [], label = "Event changed"): Promise<Made> =>
    run(calendar, seen.id, changedTo(seen, to), () => ask("change", calendar, sent(seen, calendar), to, tell), (event) => ({ label, ...(!tell.length && event && { undo: () => change(calendar, event, opposite(seen, to), [], label) }) }));
  const create = async (calendar: CalendarInfo, event: NewEvent, tell: string[] = [], label = "Event added"): Promise<Made> => {
    const outcome = await ask("create", calendar, event, tell);
    const made = "not" in outcome ? null : outcome.event;
    if (!made) return { outcome };
    draw(calendar, made.id, made)(made);
    return { outcome, done: { label, ...(!tell.length && { undo: () => remove(calendar, made) }) } };
  };

  // What can be undone, and then done again, the last one last.
  const history = useRef<{ undo: Done[]; redo: Done[] }>({ undo: [], redo: [] });
  const walking = useRef(false);
  const step = async (which: "undo" | "redo"): Promise<void> => {
    const entry = history.current[which].at(-1);
    if (!entry || walking.current) return;
    if (!entry.undo) return say({ text: TOLD });
    walking.current = true;
    const { outcome, done } = await entry.undo().finally(() => (walking.current = false));
    const back = which === "undo" ? "redo" : "undo";
    if (!done) {
      // What can't be done any more goes. What may not have arrived stays, to try again.
      if ("not" in outcome && outcome.not !== "unclear") history.current[which] = history.current[which].filter((e) => e !== entry);
      return say({ problem: true, text: `Couldn’t ${which} this`, detail: "not" in outcome ? outcome.text : undefined });
    }
    history.current[which] = history.current[which].filter((e) => e !== entry);
    history.current[back].push({ ...done, label: entry.label });
    say({ good: true, text: `${which === "undo" ? "Undid" : "Did again"}: ${entry.label}`, action: { label: which === "undo" ? "Redo" : "Undo", run: () => void step(back) } });
  };
  /** Says what was done, with its Undo. */
  const didIt = (done: Done) => {
    history.current = { undo: [...history.current.undo, done], redo: [] };
    say({ good: true, text: done.label, ...(done.undo && { action: { label: "Undo", run: () => void step("undo") } }) });
  };

  const latest = useRef(step);
  latest.current = step;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || composing(e)) return;
      // A field has its own, and what is open over the page keeps its keys.
      if ((e.target as Element | null)?.closest?.("input, textarea, [role=menu], [role=dialog], [role=alertdialog]")) return;
      const key = shortcutKey(e);
      const which = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" && e.ctrlKey && !e.shiftKey ? "redo" : undefined;
      if (!which || !history.current[which].length) return;
      e.preventDefault();
      void latest.current(which);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  return { create, change, remove, didIt, say, toasts, close };
}

/** An event as the backend knows it: its calendar by Google's name. */
const sent = (e: CalendarEvent, calendar: CalendarInfo): CalendarEvent => ({ ...e, calendar: calendar.id });
