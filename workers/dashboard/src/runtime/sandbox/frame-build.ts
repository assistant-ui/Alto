import { getApp, onAppsChanged } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { whenQuiet } from "../../apps/updates/build-moves";
import { grantsOf, type Grants } from "../permissions/permissions";
import { holds } from "../../apps/updates/release-app-tabs";
import { leaveFrame } from "./leave-frame";

type Running = { frame: HTMLIFrameElement; stop(): void };
export type Hold = (kind?: "ai") => () => void;

/** Embedded frames wait for a quiet moment to switch builds. A DID move can also pause and resume them. */
export async function keepOnBuild(
  target: InstalledApp,
  start: (app: InstalledApp, grants: Grants, hold: Hold) => Running,
  on: { current?(app: InstalledApp): boolean; changed?(): void; hold?: Hold; gone(): void; failed(error: unknown): void; placeGone?(name: string): void; shows: boolean },
): Promise<() => void> {
  let work = 0;
  const counted: Hold = (kind) => {
    const release = on.hold?.(kind);
    let held = true;
    work++;
    return () => {
      if (!held) return;
      held = false;
      work--;
      release?.();
    };
  };
  let ended = false;
  let running: Running | undefined;
  let waiting: (() => void) | undefined;
  let revision = 0;
  const use = {
    frames: () => (running ? [running.frame] : []),
    working: () => work > 0,
    looked: () => document.visibilityState === "visible",
  };
  const stop = () => {
    revision++;
    waiting?.();
    waiting = undefined;
    // As it leaves, the page flushes writes through the still open ports.
    if (running) void leaveFrame(running.frame);
    running?.stop();
    running = undefined;
  };
  const pause = (placed: boolean, name: string) => {
    if (placed) on.placeGone?.(name);
    stop();
    on.gone();
  };
  const check = (app: InstalledApp | undefined) => {
    if (!on.current || (app && on.current(app))) return true;
    on.changed?.();
    return false;
  };
  const run = async (next: InstalledApp) => {
    if (!check(next)) return;
    const mine = revision;
    const grants = await grantsOf(next.bundleId);
    if (ended || !check(next)) return;
    if (import.meta.env.VITE_APP_SCREENS === "1" && on.current) {
      const here = await getApp(next.id);
      if (ended || !check(here) || !check(next)) return;
    }
    target = next;
    running = start(next, grants, counted);
    if (revision !== mine) changed();
  };
  /** Only for a frame that is gone and can't come back: one that runs isn't ended by a look that failed. */
  const fail = (error: unknown) => {
    if (!ended) on.failed(error);
  };
  /** Looks for a newer build. One that can't be read ends nothing: the frame stays, and so does the wait for a build found before. */
  const changed = () => {
    const mine = ++revision;
    if (!running) return;
    void getApp(target.id).then((next) => {
      if (mine !== revision || !running) return;
      waiting?.();
      waiting = undefined;
      if (!check(next)) return;
      if (!next || next.hash === target.hash || next.bundleId !== target.bundleId) return;
      waiting = whenQuiet({
        ...use,
        move: (placed) => {
          // A look since has no answer yet, or couldn't be read: once the frame runs again, another one.
          const looks = mine !== revision;
          pause(placed, next.name);
          void run(next).then(() => looks && changed()).catch(fail);
        },
      });
    }, (error) => console.warn("[alto] couldn't look for a newer build:", error instanceof Error ? error.name : "unknown"));
  };
  const off = onAppsChanged(changed);
  try {
    await run(target);
  } catch (error) {
    off();
    throw error;
  }
  const free = holds({
    appId: target.id,
    running: () => !!running,
    use: on.shows ? undefined : use,
    pause: (placed) => pause(placed, target.name),
    resume: () => void getApp(target.id).then((now) => ended ? undefined : run(now ?? target)).catch(fail),
  });
  return () => {
    if (ended) return;
    ended = true;
    off();
    free();
    stop();
  };
}
