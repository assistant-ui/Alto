// Where extensions run. The app's companion origin in appOS's sandbox (workers/sandbox/src/config.ts) serves this bundle too,
// on storage of its own, so the extension host runs there and extensions can't read or write this origin's storage
// (the workbench's secrets, the sandbox's records) or change what it serves. They reach the workspace only through the
// store port (store-port.ts), and appOS's AI only through the workbench (language-model.ts). Off appOS's per-app
// origins (`pnpm app dev code`) there is none, and the extension host stays on this origin.
import { companionOrigin } from "../../../../workers/sandbox/src/config";
import type { OptionModule } from "../options";

type ExtensionHostOptions = {
  /** Added by patches/extension-host-own-origin.patch. */
  webWorkerExtensionHostOrigin?: string;
};

export default ((): ExtensionHostOptions => ({ webWorkerExtensionHostOrigin: companionOrigin(location.origin) })) satisfies OptionModule;
