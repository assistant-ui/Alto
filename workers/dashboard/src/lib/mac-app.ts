// Alto for Mac, which runs a person's agents on it, as worker.ts macDownload hands it out: there once a build of it is
// that Apple has notarized. Until then it is coming soon, and nothing else is offered in its place.
import { useEffect, useSyncExternalStore } from "react";
import { HOSTS_CLOSED } from "../../../cloud/agent-sessions";
import { altoDesktop } from "./alto-desktop";

export interface MacApp {
  /** Its download: always the newest build's. */
  zip: string;
  size: number;
}

const AT = "/desktop/Alto-mac";
/** The build that is out, or null when the site says there is none (404). Throws on anything else: that says nothing. */
const read = async (): Promise<MacApp | null> => {
  const res = await fetch(`${AT}.json`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${AT}.json answered ${res.status}`);
  const m = (await res.json()) as { size?: unknown; notarized?: unknown };
  return m.notarized === true && typeof m.size === "number" ? { zip: `${AT}.zip`, size: m.size } : null;
};

/** The last answer; undefined before the first. A read that failed changes nothing. */
let known: MacApp | null | undefined;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();
/** Asks, unless a build is known or someone is asking already. */
const ask = () => {
  if (known || reading || document.visibilityState !== "visible") return;
  reading = read()
    .then((app) => {
      known = app;
      listeners.forEach((fn) => fn());
    })
    .catch(() => {})
    .finally(() => (reading = undefined));
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};

/**
 * The download people get now: undefined until the site has said, null while there is none. Asked as each place that
 * shows it opens and whenever the page comes back into view, so one failure, or a page open since before, doesn't stay.
 */
export function useMacApp(): MacApp | null | undefined {
  useEffect(() => {
    // A listener of this place's own: the page keeps one per function, so a shared one would go with the first place that closes.
    const again = () => ask();
    again();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, []);
  return useSyncExternalStore(subscribe, () => known);
}

export const COMING_SOON = "Alto for Mac is coming soon";
/** What someone with no computer to run agents on can do about it; undefined while it's read. `mayAdd`: they may connect one (agent-sessions.ts readHosts). */
export function useSetUpWords(mayAdd: boolean | undefined): string | undefined {
  const app = useMacApp();
  if (mayAdd === undefined) return undefined;
  if (!mayAdd) return HOSTS_CLOSED;
  if (altoDesktop()) return "Set up this Mac on the Agents page";
  return app === undefined ? undefined : app ? "Set up a Mac on the Agents page" : COMING_SOON;
}
