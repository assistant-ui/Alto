// Code on appOS: Code-OSS's workbench on files kept on this device. In appOS each of the app's files is a workspace
// of its own, "Workspace" in a folder named by the file's id; a tab of its own opens "Workspace"; either opens the
// folder in ?folder= instead (File > Open Recent sets it). Framed by another site (appos-host), it first asks that page
// for its workspace (seed.ts) and opens that, or the folder in ?folder=. In a frame of its own page with ?devhost=, it's the runner's Extension
// Development Host (devhost.ts).
import { appos, type LiveFile } from "@assistant-ui/appos";
import { parentOrigin } from "../../../packages/appos-client/src/parent-origin.ts";
import { askForClipboardOnPaste } from "./clipboard";
import { devHostOf } from "./devhost";
import { DEV_HOST_FOLDER } from "./options/store-port";
import { serveEmbed } from "./seed";
import { ensureDirectory, openStore, remove, StoreError } from "./store";
import { startWorkbench, type Workbench } from "./workbench";

const DEFAULT_FOLDER = "Workspace";

/**
 * Who runs this page: "site" when a site frames it (appos.onSite), else the appOS file it runs, which is undefined in a
 * tab of its own and in appOS from before live files.
 */
async function shell(): Promise<"site" | LiveFile | undefined> {
  if (window.parent === window) return undefined;
  if (await appos.onSite()) return "site";
  return appos.liveFile().catch(() => undefined);
}

const opening = openStore();
// A file deleted in appOS takes its workspace with it. Deleting the app's last file erases the whole origin anyway.
// Set before any other appOS call, so the shell keeps the ids until these deletes are done (onLiveFileRemoved).
appos.onLiveFileRemoved(async (ids) => {
  const store = await opening;
  for (const id of ids) await remove(store, `/${id}`).catch(() => {});
});
const db = await opening;
const devHost = await devHostOf();
const file = devHost ? undefined : await shell();

if (!devHost) askForClipboardOnPaste();

if (devHost) {
  // The folder its terminals' Linux mounts (options/store-port.ts).
  await ensureDirectory(db, DEV_HOST_FOLDER);
  await startWorkbench(db, undefined, [], devHost);
} else if (file === "site") {
  // The parent's origin by the SDK's rule (parent-origin.ts), never "*": a page that frames this one now could be any
  // page. Without one, no message goes.
  const parent = parentOrigin();
  const url = new URL(location.href);
  let workbench: Workbench | undefined;
  await serveEmbed(db, url.searchParams.get("folder"), {
    async start(folder, open) {
      await ensureDirectory(db, `/${folder}`);
          workbench = await startWorkbench(db, folder, open);
    },
    run: async (command) => workbench?.run(command),
    reopen() {
      url.searchParams.delete("folder");
      location.replace(url);
    },
    post: (message) => parent && window.parent.postMessage(message, parent),
  });
} else {
  // Under the id, so the Explorer and the title show a name rather than the id.
  const url = new URL(location.href);
  const asked = url.searchParams.get("folder");
  const folder = asked || (file ? `${file.id}/${DEFAULT_FOLDER}` : DEFAULT_FOLDER);
  const ready = await ensureDirectory(db, `/${folder}`).then(
    () => true,
    (error: unknown) => {
      // A folder from Open Recent whose path is a file now (moved away, and a file took its name): this page's own
      // workspace instead.
      if (!asked || !(error instanceof StoreError && error.code === "FileNotADirectory")) throw error;
      url.searchParams.delete("folder");
      location.replace(url);
      return false;
    },
  );
  if (ready) await startWorkbench(db, folder);
}
