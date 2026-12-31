import { useState } from "react";

function read<T>(key: string | undefined, initial: T): T {
  if (!key) return initial;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (stored === null || typeof stored !== typeof initial || Array.isArray(stored) !== Array.isArray(initial)) return initial;
    return typeof initial === "object" && initial !== null && !Array.isArray(initial) ? { ...initial, ...(stored as object) } : (stored as T);
  } catch {
    return initial;
  }
}

/** Forgets what `useKept` kept under `key`; with `only`, when it is still that. */
export function forgetKept(key: string, only?: unknown) {
  try {
    if (only !== undefined && localStorage.getItem(key) !== JSON.stringify(only)) return;
    localStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/** Keeps `value` under `key` for `useKept` again, if nothing is kept there now. */
export function keepAgain(key: string, value: unknown) {
  try {
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can't be reached: nothing was kept.
  }
}

/**
 * useState for how a page was left (an open panel, a folded section, the tabs that were open), kept on this device in
 * localStorage under `key`, so a reload finds the page as it was. What is stored must be of `initial`'s kind, or
 * `initial` stands; an object's missing fields take `initial`'s. Without a key, or where storage can't be reached, it
 * is kept for this visit only. Another key (the same place, another app) has its own value.
 */
export function useKept<T>(key: string | undefined, initial: T): [T, (next: T | ((was: T) => T)) => void] {
  const [state, setState] = useState(() => ({ key, value: read(key, initial) }));
  let { value } = state;
  if (state.key !== key) {
    value = read(key, initial);
    setState({ key, value });
  }
  return [
    value,
    (next) =>
      setState((was) => {
        const value = typeof next === "function" ? (next as (was: T) => T)(was.value) : next;
        try {
          if (was.key) localStorage.setItem(was.key, JSON.stringify(value));
        } catch {
          // Kept for this visit only.
        }
        return { key: was.key, value };
      }),
  ];
}
