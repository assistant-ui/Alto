import { useState } from "react";
import { onSignIn } from "../../account/session";

/** What storage didn't take, by key: kept in this window alone, over what is stored, until a sign-out. */
const unkept = new Map<string, string>();
onSignIn((now) => now === "signing-out" && unkept.clear());
const keptNow = (key: string) => unkept.get(key) ?? localStorage.getItem(key);
function store(key: string, value: unknown) {
  const text = JSON.stringify(value);
  try {
    localStorage.setItem(key, text);
    unkept.delete(key);
  } catch {
    unkept.set(key, text);
  }
}

function read<T>(key: string | undefined, initial: T): T {
  if (!key) return initial;
  try {
    const stored: unknown = JSON.parse(keptNow(key) ?? "null");
    if (stored === null || typeof stored !== typeof initial || Array.isArray(stored) !== Array.isArray(initial)) return initial;
    return typeof initial === "object" && initial !== null && !Array.isArray(initial) ? { ...initial, ...(stored as object) } : (stored as T);
  } catch {
    return initial;
  }
}

/** Forgets what `useKept` kept under `key`; with `only`, when it is still that. */
export function forgetKept(key: string, only?: unknown) {
  try {
    if (only !== undefined && keptNow(key) !== JSON.stringify(only)) return;
    unkept.delete(key);
    localStorage.removeItem(key);
  } catch {
    // Nothing was kept.
  }
}

/** Keeps `value` under `key` for `useKept` again, if nothing is kept there now. */
export function keepAgain(key: string, value: unknown) {
  try {
    if (keptNow(key) === null) store(key, value);
  } catch {
    // Storage can't be reached: nothing was kept.
  }
}

/**
 * useState for how a page was left (an open panel, a folded section, the tabs that were open), kept on this device in
 * localStorage under `key`, so a reload finds the page as it was. What is stored must be of `initial`'s kind, or
 * `initial` stands; an object's missing fields take `initial`'s. Without a key it is kept for this visit only; where storage
 * takes nothing, as long as this window is open. Another key (the same place, another app) has its own value. The last
 * window to change it wins whole: right for what a window shows (its open panels, its tabs). Settings, several under one
 * key, belong in deviceStore (deviceChoices).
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
        if (was.key) store(was.key, value);
        return { key: was.key, value };
      }),
  ];
}
