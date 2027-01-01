// The calendar's data: the calendars of every account signed in and their events, from this app's LiveWorker.
//
// Events are fetched a week and a calendar at a time, the weeks either side too, and kept while the page shows them, in
// its memory alone, so going through weeks and switching views is instant. Coming back to the page, and every
// REFRESH_MS, all of it is out of date: what is on screen stays, and is fetched again. A calendar is fetched once it is
// shown: each account's main one is, the others as the person picks them (kept in this browser, for them alone).
//
// What is changed here (use-changes.ts) is drawn at once, over what Google last said (`drawn`): until a read of it that
// began once the change was answered, which has it, or what became of it since.
import type { LiveWorker } from "@alto-os/sdk";
import { onPageBack } from "alto-ui/on-page-away";
import { ownKept } from "alto-ui/own-kept";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import type { CalendarEvent, CalendarName, SignedIn } from "../backend/src/index";
import { chunkRange, chunksFor, endMs, eventKey, hueFor, startMs, mergeEvents, zoneKey, type DayKey } from "./calendar";

const REFRESH_MS = 2 * 60_000;
const MAIN = "primary";

/** One calendar in the legend. `account`: the address it is under. `label`: that for an account's main one, else its name. `read`: what the backend calls its account. `writable`: its events may be changed, as far as Google goes; `writes`: and the person lets Calendar do it. */
export type CalendarInfo = { key: string; id: string; account: string; read: string; main: boolean; label: string; hue: number; writable: boolean; writes: boolean };

/** A calendar's key among those of every account. By the address: the name the backend has for an account can become another's. */
const keyIn = (address: string, id: string) => `${address}|${id}`;

/** An event as changed here, null where it was taken off. `at`: when that was answered, on the clock of `ticks`; not yet, Infinity. */
type Drawn = { calendar: string; id: string; now: CalendarEvent | null; at: number };

/**
 * One calendar's events of one week. `asked`: when it was, on the clock of `ticks`. `stale`: to be fetched again. `problem`: why the last read of it failed, or
 * "signed-out", the account's Google sign-in having ended. What is there is then from before.
 */
type Week = { events: CalendarEvent[]; more: boolean; asked: number; stale: boolean; problem?: Problem | "signed-out" };
/** An account's calendars, as last read, with `problem` as a week has it. */
type Listed = { calendars?: CalendarName[]; problem?: Problem | "signed-out" };

type Shown = Record<string, boolean>;

/** The calendars and the events on `days`, in `zone`. */
export function useCalendar({ worker, accounts, days, zone }: { worker: LiveWorker; accounts: SignedIn[]; days: DayKey[]; zone: string }) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [weeks] = useState(() => new Map<string, Week>());
  const [inflight] = useState(() => new Set<string>());
  const [drawn] = useState(() => new Map<string, Drawn>());
  /** Counts on with each read that begins and each change that is answered, which puts them in order. */
  const ticks = useRef(0);
  /** How often all of it went out of date: what was asked for before the last time lands stale, and is asked for again. */
  const turns = useRef(0);
  /** By the account's name for the backend. */
  const [lists, setLists] = useState<Record<string, Listed>>({});

  const shownKey = `shown:${worker.id}`;
  const [own] = useState(() => ownKept({ left: () => setShown({}), known: () => setShown(read()) }));
  const read = () => own.kept<Shown>(shownKey) ?? {};
  const [shown, setShown] = useState(read);
  const isShown = useCallback((c: CalendarInfo) => shown[c.key] ?? c.main, [shown]);
  const toggle = (key: string, on: boolean) => {
    const next = { ...shown, [key]: on };
    setShown(next);
    own.keep(shownKey, next);
  };

  const calendars = useMemo<CalendarInfo[]>(
    () =>
      accounts
        .flatMap(({ names: [read = ""], address, writes }) =>
          (lists[read]?.calendars ?? ([{ id: MAIN, name: address, writable: true }] satisfies CalendarName[] as CalendarName[])).map(({ id, name, writable }) => ({ key: keyIn(address, id), id, account: address, read, main: id === MAIN, label: id === MAIN ? address : name, writable: !!writable, writes: !!writable && !!writes })),
        )
        .map((c, i) => ({ ...c, hue: hueFor(i) })),
    [accounts, lists],
  );
  const picked = calendars.filter(isShown);

  /** All the events there are, asked for again. */
  const readAgain = useCallback(() => {
    turns.current++;
    for (const w of weeks.values()) w.stale = true;
    changed();
  }, [weeks]);
  const refresh = useCallback(() => {
    readAgain();
    for (const { names: [read = ""] } of accounts) {
      // Its last list stays where it can't be read.
      const problem = (problem: Listed["problem"]) => setLists((was) => ({ ...was, [read]: { ...was[read], problem } }));
      callDirect<{ calendars: CalendarName[] } | null>(worker, "calendars", read).then(
        (list) => (list ? setLists((was) => ({ ...was, [read]: list })) : problem("signed-out")),
        (e) => problem(problemOf(e)),
      );
    }
  }, [worker, readAgain, accounts]);
  useEffect(() => {
    refresh();
    const stop = onPageBack(refresh);
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => (stop(), clearInterval(timer));
  }, [refresh]);

  const keyOf = (calendar: CalendarInfo, week: DayKey) => `${zoneKey(zone)}|${calendar.key}|${week}`;
  const readWeek = async (calendar: CalendarInfo, week: DayKey) => {
    const key = keyOf(calendar, week);
    if (inflight.has(key)) return;
    inflight.add(key);
    const turn = turns.current;
    const asked = ++ticks.current;
    try {
      const answer = await callDirect<{ events: CalendarEvent[]; more: boolean } | null>(worker, "events", ...chunkRange(week), calendar.id, calendar.read);
      // From here on a calendar is known by its key.
      if (answer) weeks.set(key, { asked, more: answer.more, events: answer.events.map((e) => ({ ...e, calendar: calendar.key })), stale: turn !== turns.current });
      // Nothing of the account stays once it is signed out, in any zone it was read for.
      else for (const k of [...[...weeks.keys()].filter((k) => calendars.some((c) => c.read === calendar.read && k.slice(k.indexOf("|") + 1).startsWith(`${c.key}|`))), key]) weeks.set(k, { asked, events: [], more: false, stale: false, problem: "signed-out" });
    } catch (e) {
      // The last events stay.
      const last = weeks.get(key);
      weeks.set(key, { asked: last?.asked ?? asked, events: last?.events ?? [], more: !!last?.more, stale: turn !== turns.current, problem: problemOf(e) });
    } finally {
      inflight.delete(key);
      changed();
    }
  };

  // The weeks on screen first, then the ones either side.
  const visible = chunksFor(days);
  const ahead = chunksFor(days, 1).filter((w) => !visible.includes(w));
  useEffect(() => {
    for (const week of [...visible, ...ahead])
      for (const calendar of picked) {
        const w = weeks.get(keyOf(calendar, week));
        if (!w || w.stale) void readWeek(calendar, week);
      }
  });

  /** Draws an event as it is to be (`now`, null: gone) until `over` says how it went: what Google made of it, or nothing was done. */
  const draw = (calendar: CalendarInfo, id: string, now: CalendarEvent | null) => {
    const key = eventKey({ calendar: calendar.key, id });
    const put = (now: CalendarEvent | null, at: number) => drawn.set(key, { calendar: calendar.key, id, now: now && { ...now, calendar: calendar.key }, at });
    const before = drawn.get(key);
    put(now, Infinity);
    changed();
    return (answer?: CalendarEvent | null) => {
      if (answer !== undefined) put(answer, ++ticks.current);
      else if (before) drawn.set(key, before);
      else drawn.delete(key);
      // A guest's calendar may have changed with it, or the other copy of the same meeting.
      readAgain();
    };
  };
  /** A week's events as they are drawn. */
  const eventsOf = (week: DayKey, calendar: CalendarInfo): CalendarEvent[] => {
    const w = weeks.get(keyOf(calendar, week));
    if (!w) return [];
    const over = [...drawn.values()].filter((d) => d.calendar === calendar.key && d.at > w.asked);
    if (!over.length) return w.events;
    const [from, to] = chunkRange(week).map(Date.parse) as [number, number];
    return [...w.events.filter((e) => !over.some((d) => d.id === e.id)), ...over.flatMap(({ now }) => (now && startMs(now) < to && endMs(now) >= from ? [now] : []))];
  };

  const calendarOf = (e: Pick<CalendarEvent, "calendar">) => calendars.find((c) => c.key === e.calendar);
  /** The person can change it here. */
  const canChange = (e: CalendarEvent) => !!e.mine && !!calendarOf(e)?.writes;

  const keys = visible.flatMap((week) => picked.map((c) => keyOf(c, week)));
  const on = keys.map((key) => weeks.get(key));
  const loading = on.some((w) => !w);
  /** How reading each account went: its sign-in has ended, or what of it couldn't be read, each with why. */
  const outcomes = accounts.map(({ names: [read = ""], address, ended }) => {
    const list = lists[read]?.problem;
    const its = picked.filter((c) => c.read === read).map((c) => ({ label: c.label, why: visible.map((week) => weeks.get(keyOf(c, week))?.problem).find((p) => p !== undefined) }));
    if (ended || list === "signed-out" || its.some((c) => c.why === "signed-out")) return { account: address, signedOut: true, unread: [] };
    const unread = its.flatMap(({ label, why }) => (why && why !== "signed-out" ? [{ label, why }] : []));
    return { account: address, signedOut: false, unread: list && !unread.length ? [{ label: `the other calendars of ${address}`, why: list }] : unread };
  });
  const unread = outcomes.flatMap((o) => o.unread);
  const problem = unread[0] && { ...unread[0].why, text: `Couldn’t read ${unread.map((u) => u.label).join(", ")}. ${unread[0].why.text}` };
  return {
    calendars,
    isShown,
    toggle,
    events: mergeEvents(visible.flatMap((week) => picked.map((c) => eventsOf(week, c))), canChange),
    calendarOf,
    canChange,
    /** A change to it is on its way. */
    isPending: (e: CalendarEvent) => drawn.get(eventKey(e))?.at === Infinity,
    draw,
    readAgain,
    loading,
    /** What is shown is being asked for again. */
    refreshing: !loading && (keys.some((key) => inflight.has(key)) || on.some((w) => w!.stale)),
    /** Google has more events in these weeks than it hands out at once. */
    more: on.some((w) => w?.more),
    problem,
    /** The accounts whose Google sign-in has ended. */
    signedOut: outcomes.filter((o) => o.signedOut).map((o) => o.account),
    refresh,
  };
}
