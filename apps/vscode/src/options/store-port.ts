// workspace-fs's port to this page: its store calls (store-bridge.ts) and its terminals' shells in Linux (terminal.ts,
// linux.ts). Any extension could take it, so it answers for this window's folder only; the runner's Extension
// Development Host opens no folder, and gets one of its own, which its built-in extension's file system answers for.
import type { OptionModule } from "../options";
import { linuxShells } from "../linux";
import { serveStore, type StoreChange } from "../store-bridge";
import { serveTerminals } from "../terminal";

/** The built-in extension (extensions/workspace-fs/package.json), lowercase: how the workbench keys its message ports. */
const EXTENSION_ID = "appos.workspace-fs";

const DEV_HOST_FOLDER = "/.devhost";

type StorePortOptions = { messagePorts: ReadonlyMap<string, MessagePort> };

export default (({ db, folder }): StorePortOptions => {
  const root = folder === undefined ? DEV_HOST_FOLDER : `/${folder}`;
  const { port1, port2 } = new MessageChannel();
  serveStore(port1, db, root);
  // What the guest changes in the folder, for the extension to report to the Explorer.
  serveTerminals(port1, linuxShells(db, root, (change, path) => port1.postMessage({ type: "changed", change, path } satisfies StoreChange)));
  return { messagePorts: new Map([[EXTENSION_ID, port2]]) };
}) satisfies OptionModule;
