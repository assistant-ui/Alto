// workspace-fs's port to this page: its store calls (store-bridge.ts) and its terminals' shells in Linux (terminal.ts,
// linux.ts). Any extension could take it, so it answers for this window's folder only; the runner's Extension
// Development Host opens no folder, and gets one of its own, which its built-in extension's file system answers for.
import type { OptionModule } from "../options";
import { linuxShells } from "../linux";
import type { ChangeType } from "../store";
import { inFolder, serveStore, type StoreChange } from "../store-bridge";
import { serveTerminals } from "../terminal";

/** The built-in extension (extensions/workspace-fs/package.json), lowercase: how the workbench keys its message ports, and the extension that owns the language model (language-model.ts). */
export const EXTENSION_ID = "appos.workspace-fs";

/** Where this app's windows on this device tell each other what they changed in the store. */
const CHANGES_CHANNEL = "code-store-changes";

/** The Extension Development Host's folder: main.ts makes it before the window starts. */
export const DEV_HOST_FOLDER = "/.devhost";

type StorePortOptions = { messagePorts: ReadonlyMap<string, MessagePort> };

export default (({ db, folder }): StorePortOptions => {
  const root = folder === undefined ? DEV_HOST_FOLDER : `/${folder}`;
  const { port1, port2 } = new MessageChannel();
  const tell = (change: ChangeType, path: string) => port1.postMessage({ type: "changed", change, path } satisfies StoreChange);
  // Another window (another tab on this folder) changes the same files: what it changed, for this extension to report too.
  const others = new BroadcastChannel(CHANGES_CHANNEL);
  others.onmessage = ({ data }: MessageEvent<{ change: ChangeType; path: string }[]>) => {
    for (const { change, path } of data) if (inFolder(path, root)) tell(change, path);
  };
  const share = (changes: { change: ChangeType; path: string }[]) => others.postMessage(changes);
  serveStore(port1, db, root, share);
  // What the guest changes in the folder, for the extension to report to the Explorer.
  serveTerminals(
    port1,
    linuxShells(db, root, (change, path) => {
      tell(change, path);
      share([{ change, path }]);
    }),
  );
  return { messagePorts: new Map([[EXTENSION_ID, port2]]) };
}) satisfies OptionModule;
