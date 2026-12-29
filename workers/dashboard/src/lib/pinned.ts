// The files, folders and apps the person pinned: they stand in the sidebar's Pinned, over Recents (shell/sidebar/nav-sidebar.tsx),
// on a new tab and in Library, and a start page's card says a file is (apps/start/start-pane.tsx). Kept on this device, as how Recents shows is: each file
// by its key (files/listing/entries.ts HomeFile.key), each app by appPin, each folder by folderPin, the newest pin last.
import type { AppSummary } from "../apps/records/model";
import { deviceStore } from "../platform/storage/device-store";
import type { HomeFile, HostFolder } from "../files/listing/entries";

const pins = deviceStore<readonly string[]>("alto:pinned", (kept) => (Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : []));

/** What is pinned, by those keys, in the order it was pinned. */
export const usePinned = pins.use;
export const readPinned = pins.read;

/** An app's key among the pins. */
export const appPin = (id: string) => `app:${id}`;

/** A folder's key among the pins, which is Library's id for it. */
export const folderPin = (host: string, id: string) => `folder:${host}:${id}`;

/** What is pinned as it shows, the newest pin first: each pin's app, file or folder among all there are, and none for one that isn't there. */
export const pinnedThings = (pins: readonly string[], apps: AppSummary[], files: HomeFile[], folders: HostFolder[] = []) =>
  [...pins].reverse().flatMap((key): ({ app: AppSummary } | { file: HomeFile } | { folder: HostFolder })[] => {
    const app = apps.find((a) => appPin(a.id) === key);
    const file = files.find((f) => f.key === key);
    const folder = folders.find((d) => folderPin(d.host, d.id) === key);
    return app ? [{ app }] : file ? [{ file }] : folder ? [{ folder }] : [];
  });

// Library names a file "file:" and its key, and an app and a folder as they are pinned.
const FILE = "file:";
export const pinOf = (id: string) => (id.startsWith(FILE) ? id.slice(FILE.length) : id);
export const pinnedId = (pin: string) => (/^(app|folder):/.test(pin) ? pin : FILE + pin);

/** Pins the file or app with this key, or takes its pin off. */
export const setPinned = (key: string, on: boolean) => pins.change((was) => (on || was.includes(key) ? [...was.filter((k) => k !== key), ...(on ? [key] : [])] : was));

/** Pins these under the ones there, as pinned before them. `kept`: called once they are stored (deviceStore). */
export const pinBefore = (keys: string[], kept: () => void) => pins.change((was) => [...new Set(keys)].filter((k) => !was.includes(k)).concat(was), kept);

/** A file's key changed, as it moved to a host (files/livefile/hosts.ts moveLiveFileTo): its pin is that key's now, in its place. */
export const movePin = (from: string, to: string) => pins.change((was) => (was.includes(from) ? was.map((k) => (k === from ? to : k)) : was));
