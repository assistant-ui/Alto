// A small thing the shell keeps on this device (localStorage), the same in every window of this browser: the pinned
// files (pinned.ts), the apps opened (opened-apps.ts).
import { useSyncExternalStore } from "react";

/**
 * What is kept under `key`, as `parse` reads it (null: nothing yet; it takes whatever is there, as an older build may
 * have kept it otherwise). `use` is it on a page, as any window changes it. `change` makes a change on what is there
 * now, so one another window just made stays; the same value back changes nothing. Where storage can't be reached or
 * is full, it is kept for this visit only.
 */
export function deviceStore<T>(key: string, parse: (kept: unknown) => T): { use(): T; change(next: (was: T) => T): void } {
  const listeners = new Set<() => void>();
  let value: { now: T } | undefined;
  let unkept = false;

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
    for (const fn of listeners) fn();
  });

  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  };
  return {
    use: () => useSyncExternalStore(subscribe, read),
    change(next) {
      const was = fresh();
      const now = next(was);
      if (now === was) return;
      value = { now };
      try {
        localStorage.setItem(key, JSON.stringify(now));
        unkept = false;
      } catch {
        unkept = true;
      }
      for (const fn of listeners) fn();
    },
  };
}
