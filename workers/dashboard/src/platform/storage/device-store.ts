// A small thing the shell keeps on this device (localStorage), the same in every window of this browser: the pinned
// files, the apps opened.
import { useSyncExternalStore } from "react";

/**
 * What is kept under `key`, as `parse` reads it (null: nothing yet; it takes whatever is there, as an older build may
 * have kept it otherwise). `use` is it on a page, as any window changes it, and `read` it as it is now. `change` makes a change on what is there
 * now, so one another window just made stays; the same value back changes nothing. Where storage can't be reached or
 * is full, it is kept for this visit only. `kept` is called once the change is stored: at once, or with a later one that
 * is; never where another window's change took its place first.
 */
export function deviceStore<T>(key: string, parse: (kept: unknown) => T): { use(): T; read(): T; change(next: (was: T) => T, kept?: () => void): void } {
  const listeners = new Set<() => void>();
  let value: { now: T } | undefined;
  let unkept = false;
  let waiting: (() => void)[] = [];

  const fresh = (): T => {
    if (value && unkept) return value.now;
    try {
      value = { now: parse(JSON.parse(localStorage.getItem(key) ?? "null")) };
    } catch {
      value ??= { now: parse(null) };
    }
    return value.now;
  };
  const read = () => (value ? value.now : fresh());

  // For as long as the page is, not only while something shows it: what opens later reads what is there then.
  globalThis.window?.addEventListener("storage", (e) => {
    if (e.key !== key && e.key !== null) return;
    value = undefined;
    unkept = false;
    waiting = [];
    for (const fn of listeners) fn();
  });

  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  };
  return {
    use: () => useSyncExternalStore(subscribe, read),
    read: fresh,
    change(next, kept) {
      const was = fresh();
      const now = next(was);
      if (kept) waiting.push(kept);
      if (now !== was) {
        value = { now };
        try {
          localStorage.setItem(key, JSON.stringify(now));
          unkept = false;
        } catch {
          unkept = true;
        }
        for (const fn of listeners) fn();
      }
      if (!unkept) for (const fn of waiting.splice(0)) fn();
    },
  };
}

/** Several choices under one key (an object's fields; one that is missing is as in `initial`): the same in every window, so a choice made in one stays when another is made in the next. */
export const deviceChoices = <T extends object>(key: string, initial: T) => deviceStore<T>(key, (kept) => (kept && typeof kept === "object" && !Array.isArray(kept) ? { ...initial, ...kept } : initial));
