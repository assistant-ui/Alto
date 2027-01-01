// The calendar's data: the account's calendars and their events, from this app's LiveWorker.
//
// Events are fetched a week and a calendar at a time, the weeks either side too, and kept while the page shows them, in
// its memory alone, so going through weeks and switching views is instant. Coming back to the page, and every
// REFRESH_MS, all of it is out of date: what is on screen stays, and is fetched again. A calendar is fetched once it is
// shown: the main one is, the others as the person picks them (kept in this browser, for them alone).
import type { LiveWorker } from "@alto-os/sdk";
import { onPageBack } from "alto-ui/on-page-away";
import { ownKept } from "alto-ui/own-kept";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import type { CalendarEvent, CalendarName } from "../backend/src/index";
import { chunkRange, chunksFor, hueFor, mergeEvents, type DayKey } from "./calendar";

const REFRESH_MS = 2 * 60_000;
const MAIN = "primary";

/** One calendar in the legend. `label`: the account's address for the main one, else its name. */
export type CalendarInfo = CalendarName & { label: string; hue: number };

/** One calendar's events of one week. `stale`: to be fetched again. `failed`: it couldn't be read, so its events are unknown. */
type Week = { events: CalendarEvent[]; more: boolean; stale: boolean; failed?: true };

const UNKNOWN: Week = { events: [], more: false, stale: false, failed: true };

type Shown = Record<string, boolean>;

/** The calendars and the events on `days`, in `zone`. */
export function useCalendar({ worker, account, days, zone }: { worker: LiveWorker; account: string; days: DayKey[]; zone: string }) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  const [weeks] = useState(() => new Map<string, Week>());
  const [inflight] = useState(() => new Set<string>());
  /** How often all of it went out of date: what was asked for before the last time lands stale, and is asked for again. */
  const turns = useRef(0);
  const [names, setNames] = useState<CalendarName[]>();
  const [problem, setProblem] = useState<Problem>();
  const [signedOut, setSignedOut] = useState(false);

  const shownKey = `shown:${worker.id}`;
  const [own] = useState(() => ownKept({ left: () => setShown({}), known: () => setShown(read()) }));
  const read = () => own.kept<Shown>(shownKey) ?? {};
  const [shown, setShown] = useState(read);
  const isShown = useCallback((id: string) => shown[id] ?? id === MAIN, [shown]);
  const toggle = (id: string, on: boolean) => {
    const next = { ...shown, [id]: on };
    setShown(next);
    own.keep(shownKey, next);
  };

  const calendars = useMemo<CalendarInfo[]>(
    () => (names ?? [{ id: MAIN, name: account }]).map((c, i) => ({ ...c, label: c.id === MAIN ? account : c.name, hue: hueFor(i) })),
    [names, account],
  );
  const picked = calendars.filter((c) => isShown(c.id));

  const refresh = useCallback(() => {
    turns.current++;
    for (const w of weeks.values()) w.stale = true;
    callDirect<{ calendars: CalendarName[] }>(worker, "calendars").then(
      ({ calendars }) => setNames(calendars),
      (e) => setProblem(problemOf(e)),
    );
    changed();
  }, [worker, weeks]);
  useEffect(() => {
    refresh();
    const stop = onPageBack(refresh);
    const timer = setInterval(() => document.visibilityState === "visible" && refresh(), REFRESH_MS);
    return () => (stop(), clearInterval(timer));
  }, [refresh]);

  const keyOf = (calendar: string, week: DayKey) => `${zone}|${calendar}|${week}`;
  const readWeek = async (calendar: CalendarInfo, week: DayKey) => {
    const key = keyOf(calendar.id, week);
    if (inflight.has(key)) return;
    inflight.add(key);
    const turn = turns.current;
    try {
      const answer = await callDirect<{ events: CalendarEvent[]; more: boolean } | null>(worker, "events", ...chunkRange(week, zone), calendar.id);
      setSignedOut(!answer);
      if (answer) {
        weeks.set(key, { ...answer, stale: turn !== turns.current });
        setProblem(undefined);
      } else {
        // Nothing of the account stays once it is signed out.
        for (const k of [...weeks.keys(), key]) weeks.set(k, { ...UNKNOWN });
      }
    } catch (e) {
      // The last events stay.
      const last = weeks.get(key);
      weeks.set(key, { events: last?.events ?? [], more: !!last?.more, stale: turn !== turns.current, ...((!last || last.failed) && { failed: true }) });
      const failed = problemOf(e);
      setProblem({ ...failed, text: `Couldn’t read ${calendar.label}. ${failed.text}` });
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
        const w = weeks.get(keyOf(calendar.id, week));
        if (!w || w.stale) void readWeek(calendar, week);
      }
  });

  const keys = visible.flatMap((week) => picked.map((c) => keyOf(c.id, week)));
  const on = keys.map((key) => weeks.get(key));
  const loading = on.some((w) => !w);
  return {
    calendars,
    isShown,
    toggle,
    events: mergeEvents(on.map((w) => w?.events ?? []), zone),
    loading,
    /** What is shown is being asked for again. */
    refreshing: !loading && (keys.some((key) => inflight.has(key)) || on.some((w) => w!.stale)),
    /** Google has more events in these weeks than it hands out at once. */
    more: on.some((w) => w?.more),
    failed: on.some((w) => w?.failed),
    problem,
    /** The file has no Google sign-in any more. */
    signedOut,
    refresh,
  };
}
