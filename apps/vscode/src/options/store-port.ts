// workspace-fs's port to this page (store-bridge.ts), over which it makes its store calls. Any extension could take
// it, so it answers for this window's folder only; the runner's Extension Development Host opens no folder, and gets
// one of its own, which its built-in extension's file system answers for.
import type { OptionModule } from "../options";
import { createStorePort } from "../store-bridge";

/** The built-in extension (extensions/workspace-fs/package.json), lowercase: how the workbench keys its message ports. */
const EXTENSION_ID = "appos.workspace-fs";

const DEV_HOST_FOLDER = "/.devhost";

type StorePortOptions = { messagePorts: ReadonlyMap<string, MessagePort> };

export default (({ db, folder }): StorePortOptions => ({
  messagePorts: new Map([[EXTENSION_ID, createStorePort(db, folder === undefined ? DEV_HOST_FOLDER : `/${folder}`)]]),
})) satisfies OptionModule;
