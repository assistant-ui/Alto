// What this app is called: its manifest's name. A fork of Canvas is this same code under a manifest of its own ("My
// Canvas", workers/dashboard/src/lib/fork-bundle.ts), so no name is written in the page.
import { useSyncExternalStore } from "react";

let name: string | undefined;
const listeners = new Set<() => void>();
void fetch("/manifest.webmanifest")
  .then((r) => r.json() as Promise<{ name?: string; short_name?: string }>)
  .then(
    (m) => m.short_name || m.name,
    () => undefined,
  )
  .then((said) => {
    name = said || document.title;
    listeners.forEach((fn) => fn());
  });

const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));
/** The app's name; empty for the moment before its manifest is read. */
export const useAppName = (): string => useSyncExternalStore(subscribe, () => name) ?? "";
