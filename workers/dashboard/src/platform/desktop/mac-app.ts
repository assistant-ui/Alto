// Alto for Mac, which runs a person's agents on it, as the Worker's macDownload hands it out: there once a build of it is
// that Apple has notarized. Until then it is coming soon, and nothing else is offered in its place.
import { useEffect, useSyncExternalStore } from "react";
import { HOSTS_CLOSED } from "../../../../cloud/agents/sessions/protocol";
import { deviceStore } from "../storage/device-store";
import { altoDesktop } from "./alto-desktop";

export interface MacApp {
  /** Its download: always the newest build's. */
  file: string;
  size: number;
  /** A disk image, out of which Alto is dragged into Applications; else a zip. */
  image: boolean;
}

const AT = "/desktop/Alto-mac";
/** The build that is out, or null when the site says there is none (404). Throws on anything else: that says nothing. */
const read = async (): Promise<MacApp | null> => {
  const res = await fetch(`${AT}.json`, { cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`${AT}.json answered ${res.status}`);
  const m = (await res.json()) as { size?: unknown; notarized?: unknown; dmg?: { file?: unknown; size?: unknown } };
  if (m.notarized !== true) return null;
  if (typeof m.dmg?.file === "string" && typeof m.dmg.size === "number") return { file: `${AT}.dmg`, size: m.dmg.size, image: true };
  return typeof m.size === "number" ? { file: `${AT}.zip`, size: m.size, image: false } : null;
};

/** The last answer; undefined before the first. A read that failed changes nothing. */
let known: MacApp | null | undefined;
/** Whether a build was out, as last answered on this device: no more of it, as the download is always the newest answer's. */
const out = deviceStore<boolean>("alto:mac-out", (kept) => kept === true);
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();
/**
 * Asks, unless someone is asking already, and gives the last answer. Again each time, never from memory: a new build is a zip alone until its disk
 * image is out, and the size and the steps are of the one people get.
 */
export const askMacApp = async (): Promise<MacApp | null | undefined> => {
  if (document.visibilityState === "visible")
    await (reading ??= read()
      .then((app) => {
        out.change(() => !!app);
        if (known && app && known.file === app.file && known.size === app.size) return;
        known = app;
        listeners.forEach((fn) => fn());
      })
      .catch(() => {})
      .finally(() => (reading = undefined)));
  return known;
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
    if (altoDesktop()) return;
    // A listener of this place's own: the page keeps one per function, so a shared one would go with the first place that closes.
    const again = () => void askMacApp();
    again();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, []);
  return useSyncExternalStore(subscribe, () => known);
}

/** Whether there is one, for a button that leads to its page: as last answered, so that it is there as Alto starts. */
export function useMacAppOut(): boolean {
  useMacApp();
  return out.use();
}

/** On a Mac, where it runs. (An iPad says it is one, and has touch.) */
export const onMac = () => /Mac/.test(navigator.platform) && navigator.maxTouchPoints < 2;
/** Its page: the one place that has the download. */
export const MAC_PAGE = "/mac";

export const COMING_SOON = "Alto for Mac is coming soon";
/** What someone with no computer to run agents on can do about it; undefined while it's read. `mayAdd`: they may connect one (readHosts). */
export function setUpWords(mayAdd: boolean | undefined): string | undefined {
  if (mayAdd === undefined) return undefined;
  return mayAdd ? "Add a computer in Settings, under Agents" : HOSTS_CLOSED;
}
