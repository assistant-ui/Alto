// Changing events from the page (the backend's create, change, remove and restore): what is asked is drawn at once, goes
// back where it was when it couldn't be done, and can be taken back (the toast's Undo, ⌘Z; ⇧⌘Z does it again) as long as
// the page is open. What somebody else was told can't.
import type { LiveWorker } from "@alto-os/sdk";
import { composing, shortcutKey } from "alto-ui/keys";
import type { Toast } from "alto-ui/kit/toasts";
import { useEffect, useRef, useState } from "react";
import { callDirect } from "../../shared/direct";
import type { Answer, CalendarEvent, Change, NewEvent, Outcome } from "../backend/src/index";
import { wordsOf, type Plan } from "./propose";
import type { CalendarInfo, useCalendar } from "./use-calendar";

/** Something that was done. `undo` does the opposite, which can be undone in its turn. */
type Done = { label: string; note?: string; undo?: () => Promise<Made> };
/** How it went, and where it was done, that. */
export type Made = { outcome: Outcome; done?: Done };

const SHOWN_MS = 8000;
const TOLD = "Others were told of this, so it can’t be undone.";
const NO_TITLE = "(No title)";
/** An id for a new event, in the letters Google takes: one that is asked for twice is made once. */
export const newId = () => crypto.randomUUID().replaceAll("-", "");

/** What puts back what `change` changes of `was`. An event's missing title is none. */
const opposite = (was: CalendarEvent, change: Change): Change => ({
  ...(change.summary !== undefined && { summary: was.summary === NO_TITLE ? "" : was.summary }),
  ...(change.location !== undefined && { location: was.location ?? "" }),
  ...(change.description !== undefined && { description: was.description ?? "" }),
  ...(change.move && { move: { from: change.move.to, to: change.move.from } }),
  ...(change.time && { time: { start: was.allDay ? was.start : new Date(was.start).toISOString(), end: was.allDay ? was.end : new Date(was.end).toISOString(), allDay: was.allDay, timeZone: was.timeZone } }),
});

const changedTo = (e: CalendarEvent, { time, move: _, ...words }: Change): CalendarEvent => ({ ...e, ...words, ...(time && { start: time.start, end: time.end, allDay: time.allDay }), summary: words.summary === undefined ? e.summary : words.summary || NO_TITLE });

export function useChanges(worker: LiveWorker, { draw, readAgain }: Pick<ReturnType<typeof useCalendar>, "draw" | "readAgain">) {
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

  /** Draws what is asked for (`now`; undefined: nothing to draw), asks, and draws what came of it. */
  const run = async (calendar: CalendarInfo, id: string, now: CalendarEvent | null | undefined, call: () => Promise<Outcome>, done: (event: CalendarEvent | null) => Done): Promise<Made> => {
    const over = now === undefined ? readAgain : draw(calendar, id, now);
    const outcome = await call();
    if ("not" in outcome) {
      over(outcome.not === "changed" ? outcome.event : outcome.not === "gone" ? null : undefined);
      return { outcome };
    }
    over(outcome.event);
    return { outcome, done: done(outcome.event) };
  };

  const call = (method: string, calendar: CalendarInfo, seen: CalendarEvent, ...args: unknown[]) => () => ask(method, calendar, { ...seen, calendar: calendar.id }, ...args);
  // Each answers how it went. A series has no place of its own on the page: what became of it is read again.
  const change = (calendar: CalendarInfo, seen: CalendarEvent, to: Change, tell: string[], label: string, whole = false): Promise<Made> =>
    run(calendar, seen.id, whole ? undefined : changedTo(seen, to), call("change", calendar, seen, to, tell), (event) => ({ label, ...(!tell.length && event && { undo: () => change(calendar, event, opposite(seen, to), [], label, whole) }) }));
  const remove = (calendar: CalendarInfo, seen: CalendarEvent, tell: string[], label: string, whole = false): Promise<Made> =>
    run(calendar, seen.id, whole ? undefined : null, call("remove", calendar, seen, tell), () => ({ label, ...(!tell.length && { undo: () => restore(calendar, seen, label, whole) }) }));
  const create = async (calendar: CalendarInfo, event: NewEvent, tell: string[], label: string, before: NewEvent[] = []): Promise<Made> => {
    const outcome = await ask("create", calendar, event, tell, before);
    const made = "not" in outcome ? null : outcome.event;
    if (!made) return { outcome };
    draw(calendar, made.id, made)(made);
    return { outcome, done: { label, ...(!tell.length && { undo: () => remove(calendar, made, [], label) }) } };
  };
  /**
   * Google keeps what was deleted as "cancelled" for a while, and takes it back as "confirmed". Where it refuses that, a
   * single event of the person's own is made anew, which is said; a series can't be from what the page knows.
   */
  const restore = async (calendar: CalendarInfo, was: CalendarEvent, label: string, whole: boolean): Promise<Made> => {
    const made = await run(calendar, was.id, whole ? undefined : was, () => ask("restore", calendar, was.id), (event) => ({ label, undo: () => remove(calendar, event ?? was, [], label, whole) }));
    if (!("not" in made.outcome) || made.outcome.not === "unclear" || made.outcome.not === "read-only") return made;
    if (whole || !was.mine) return { outcome: { not: "refused", text: "Google didn’t bring it back. For 30 days it is in the trash in Google Calendar." } };
    const { time } = opposite(was, { time: { start: was.start, end: was.end, allDay: was.allDay } });
    const title = was.summary === NO_TITLE ? "" : was.summary;
    const anew = await create(calendar, { id: newId(), summary: title, ...time!, location: was.location, description: was.description }, [], label);
    return anew.done ? { ...anew, done: { ...anew.done, note: "Google didn’t bring it back, so it was made anew, without guests." } } : anew;
  };
  const answer = (calendar: CalendarInfo, seen: CalendarEvent, to: Answer, off: boolean, tell: string[], whole: boolean, label: (over: CalendarEvent | null) => string): Promise<Made> =>
    run(calendar, seen.id, whole ? undefined : off ? null : { ...seen, response: to }, call("answer", calendar, seen, to, off, tell), (event) => ({ label: label(event) }));

  /** Carries out what was asked for. `tell`: who hears of it, whom the person said yes to. */
  const carryOut = (plan: Plan, tell: string[]): Promise<Made> => {
    const { calendar, event, act, series } = plan;
    const [label] = wordsOf(plan, null);
    if (act.do === "create") return create(calendar, act.make, tell, label, act.before);
    if (act.do === "change") return change(calendar, event, act.to, tell, label, !!series);
    if (act.do === "remove") return remove(calendar, event, tell, label, !!series);
    return answer(calendar, event, act.answer, act.off, tell, !!series, (over) => wordsOf(plan, over)[0]);
  };
  /** A whole series, by the id an occurrence has of it. */
  const seriesOf = (calendar: CalendarInfo, id: string) => ask("event", calendar, id);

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
    say({ good: true, text: `${which === "undo" ? "Undid" : "Did again"}: ${entry.label}`, detail: done.note, action: { label: which === "undo" ? "Redo" : "Undo", run: () => void step(back) } });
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

  return { carryOut, seriesOf, didIt, say, toasts, close };
}

