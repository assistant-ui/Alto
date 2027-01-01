// The calendar's data: the calendars of every account signed in and their events, from this app's LiveWorker.
//
// Events are fetched a week and a calendar at a time, the weeks either side too, and kept while the page shows them, in
// its memory alone, so going through weeks and switching views is instant. Coming back to the page, and every
// REFRESH_MS, all of it is out of date: what is on screen stays, and is fetched again. A calendar is fetched once it is
// shown: each account's main one is, the others as the person picks them (kept in this browser, for them alone).
import type { LiveWorker } from "@alto-os/sdk";
import { onPageBack } from "alto-ui/on-page-away";
import { ownKept } from "alto-ui/own-kept";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import type { CalendarEvent, CalendarName, SignedIn } from "../backend/src/index";
import { chunkRange, chunksFor, hueFor, mergeEvents, zoneKey, type DayKey } from "./calendar";

const REFRESH_MS = 2 * 60_000;
const MAIN = "primary";

/** One calendar in the legend. `account`: the address it is under. `label`: that for an account's main one, else its name. `read`: what the backend calls its account. */
export type CalendarInfo = { key: string; id: string; account: string; read: string; main: boolean; label: string; hue: number };

/** A calendar's key among those of every account. By the address: the name the backend has for an account can become another's. */
const keyIn = (address: string, id: string) => `${address}|${id}`;

/**
 * One calendar's events of one week. `stale`: to be fetched again. `problem`: why the last read of it failed, or
 * "signed-out", the account's Google sign-in having ended. What is there is then from before.
 */
type Week = { events: CalendarEvent[]; more: boolean; stale: boolean; problem?: Problem | "signed-out" };
/** An account's calendars, as last read, with `problem` as a week has it. */
type Listed = { calendars?: CalendarName[]; problem?: Problem | "signed-out" };

type Shown = Record<string, boolean>;

/** The calendars and the events on `days`, in `zone`. */
export function useCalendar({ worker, accounts, days, zone }: { worker: LiveWorker; accounts: SignedIn[]; days: DayKey[]; zone: string }) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [weeks] = useState(() => new Map<string, Week>());
  const [inflight] = useState(() => new Set<string>());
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
        .flatMap(({ names: [read = ""], address }) =>
          (lists[read]?.calendars ?? [{ id: MAIN, name: address }]).map(({ id, name }) => ({ key: keyIn(address, id), id, account: address, read, main: id === MAIN, label: id === MAIN ? address : name })),
        )
        .map((c, i) => ({ ...c, hue: hueFor(i) })),
    [accounts, lists],
  );
  const picked = calendars.filter(isShown);

  const refresh = useCallback(() => {
    turns.current++;
    for (const w of weeks.values()) w.stale = true;
    for (const { names: [read = ""] } of accounts) {
      // Its last list stays where it can't be read.
      const problem = (problem: Listed["problem"]) => setLists((was) => ({ ...was, [read]: { ...was[read], problem } }));
      callDirect<{ calendars: CalendarName[] } | null>(worker, "calendars", read).then(
        (list) => (list ? setLists((was) => ({ ...was, [read]: list })) : problem("signed-out")),
        (e) => problem(problemOf(e)),
      );
    }
    changed();
  }, [worker, weeks, accounts]);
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
    try {
      const answer = await callDirect<{ events: CalendarEvent[]; more: boolean } | null>(worker, "events", ...chunkRange(week), calendar.id, calendar.read);
      // From here on a calendar is known by its key.
      if (answer) weeks.set(key, { more: answer.more, events: answer.events.map((e) => ({ ...e, calendar: calendar.key })), stale: turn !== turns.current });
      // Nothing of the account stays once it is signed out, in any zone it was read for.
      else for (const k of [...[...weeks.keys()].filter((k) => calendars.some((c) => c.read === calendar.read && k.slice(k.indexOf("|") + 1).startsWith(`${c.key}|`))), key]) weeks.set(k, { events: [], more: false, stale: false, problem: "signed-out" });
    } catch (e) {
      // The last events stay.
      const last = weeks.get(key);
      weeks.set(key, { events: last?.events ?? [], more: !!last?.more, stale: turn !== turns.current, problem: problemOf(e) });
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

  const keys = visible.flatMap((week) => picked.map((c) => keyOf(c, week)));
  const on = keys.map((key) => weeks.get(key));
  const loading = on.some((w) => !w);
  /** How reading each account went: its sign-in has ended, or what of it couldn't be read, each with why. */
  const outcomes = accounts.map(({ names: [read = ""], address }) => {
    const list = lists[read]?.problem;
    const its = picked.filter((c) => c.read === read).map((c) => ({ label: c.label, why: visible.map((week) => weeks.get(keyOf(c, week))?.problem).find((p) => p !== undefined) }));
    if (list === "signed-out" || its.some((c) => c.why === "signed-out")) return { account: address, signedOut: true, unread: [] };
    const unread = its.flatMap(({ label, why }) => (why && why !== "signed-out" ? [{ label, why }] : []));
    return { account: address, signedOut: false, unread: list && !unread.length ? [{ label: `the other calendars of ${address}`, why: list }] : unread };
  });
  const unread = outcomes.flatMap((o) => o.unread);
  const problem = unread[0] && { ...unread[0].why, text: `Couldn’t read ${unread.map((u) => u.label).join(", ")}. ${unread[0].why.text}` };
  return {
    calendars,
    isShown,
    toggle,
    events: mergeEvents(on.map((w) => w?.events ?? [])),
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
