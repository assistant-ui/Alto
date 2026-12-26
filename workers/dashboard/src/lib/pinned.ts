// The files and apps the person pinned: they stand in the sidebar's Pinned, over Recents (components/NavSidebar.tsx),
// and a start page's card says a file is (start/StartPane.tsx). Kept on this device, as how Recents shows is: each file
// by its key (lib/files.ts HomeFile.key), each app by appPin ("app:<id>", NavSidebar.tsx), the newest pin last.
import { deviceStore } from "./device-store";

const pins = deviceStore<readonly string[]>("alto:pinned", (kept) => (Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : []));

/** What is pinned, by those keys, in the order it was pinned. */
export const usePinned = pins.use;

/** Pins the file or app with this key, or takes its pin off. */
export const setPinned = (key: string, on: boolean) => pins.change((was) => (on || was.includes(key) ? [...was.filter((k) => k !== key), ...(on ? [key] : [])] : was));

/** A file's key changed, as it moved to a host (live-files.ts moveLiveFileTo): its pin is that key's now, in its place. */
export const movePin = (from: string, to: string) => pins.change((was) => (was.includes(from) ? was.map((k) => (k === from ? to : k)) : was));
