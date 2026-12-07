// VS Code on appOS: Code-OSS's workbench on files kept on this device. In appOS each of the app's files is a workspace
// of its own, "Workspace" in a folder named by the file's id; a tab of its own opens "Workspace"; either opens the
// folder in ?folder= instead (File > Open Recent sets it). Framed by another site (appos-host), it first asks that page
// for its workspace (seed.ts) and opens that, or the folder in ?folder=. In a frame of its own page with ?devhost=, it's the runner's Extension
// Development Host (devhost.ts).
import { appos, CloudError, type LiveFile } from "appos-client";
import { devHostOf } from "./devhost";
import { serveEmbed } from "./seed";
import { ensureDirectory, openStore, remove } from "./store";
import { startWorkbench, type Workbench } from "./workbench";

const DEFAULT_FOLDER = "Workspace";

/**
 * Who runs this page: "site" when a site frames it (appos-host answers the shell's hello with "unavailable"), else the
 * appOS file it runs, which is undefined in a tab of its own and in appOS from before live files.
 */
async function shell(): Promise<"site" | LiveFile | undefined> {
  if (window.parent === window) return undefined;
  try {
    return await appos.liveFile();
  } catch (error) {
    return error instanceof CloudError && error.code === "unavailable" ? "site" : undefined;
  }
}

const db = await openStore();
const devHost = await devHostOf();
const file = devHost ? undefined : await shell();

if (devHost) {
  document.getElementById("waiting")?.remove();
  await startWorkbench(db, undefined, [], devHost);
} else if (file === "site") {
  const parentOrigin = location.ancestorOrigins?.[0] ?? "*";
  const url = new URL(location.href);
  let workbench: Workbench | undefined;
  await serveEmbed(db, url.searchParams.get("folder"), {
    async start(folder, open) {
      await ensureDirectory(db, `/${folder}`);
      document.getElementById("waiting")?.remove();
      workbench = await startWorkbench(db, folder, open);
    },
    run: async (command) => workbench?.run(command),
    reopen() {
      url.searchParams.delete("folder");
      location.replace(url);
    },
    post: (message) => window.parent.postMessage(message, parentOrigin),
  });
} else {
  // A file deleted in appOS takes its workspace with it. Deleting the app's last file erases the whole origin anyway.
  appos.onLiveFileRemoved(async (ids) => {
    for (const id of ids) await remove(db, `/${id}`).catch(() => {});
  });
  // Under the id, so the Explorer and the title show a name rather than the id.
  const folder = new URL(location.href).searchParams.get("folder") || (file ? `${file.id}/${DEFAULT_FOLDER}` : DEFAULT_FOLDER);
  await ensureDirectory(db, `/${folder}`);
  document.getElementById("waiting")?.remove();
  await startWorkbench(db, folder);
}
