// Code on Alto: Code-OSS's workbench on files kept on this device. In Alto each of the app's files is a workspace
// of its own, "Workspace" in a folder named by the file's id; a tab of its own opens "Workspace"; either opens the
// folder in ?folder= instead (File > Open Recent sets it). Framed by another site (@alto-os/shell), it first asks that page
// for its workspace (seed.ts) and opens that, or the folder in ?folder=. In a frame of its own page with ?devhost=, it's the runner's Extension
// Development Host (devhost.ts).
import { alto, type LiveFile } from "@alto-os/sdk";
import { parentOrigin } from "../../../packages/sdk/src/parent-origin.ts";
import { askForClipboardOnPaste } from "./clipboard";
import { devHostOf } from "./devhost";
import { DEV_HOST_FOLDER } from "./options/store-port";
import { serveEmbed } from "./seed";
import { ensureDirectory, openStore, remove, StoreError } from "./store";
import { startWorkbench, type Workbench } from "./workbench";

const DEFAULT_FOLDER = "Workspace";

/**
 * Who runs this page: "site" when a site frames it (alto.onSite), else the Alto file it runs, which is undefined in a
 * tab of its own and in Alto from before live files.
 */
async function shell(): Promise<"site" | LiveFile | undefined> {
  if (window.parent === window) return undefined;
  if (await alto.onSite()) return "site";
  return alto.liveFile().catch(() => undefined);
}

/** Framed by a site (alto.onSite), once that's known: it hears of a start that failed, as of a seed (seed.ts). */
let site = false;
// The parent's origin by the SDK's rule (parent-origin.ts), never "*": a page that frames this one now could be any
// page. Without one, no message goes.
const parent = parentOrigin();
const post = (message: { type: string; message?: string }) => parent && window.parent.postMessage(message, parent);

/** A start that failed: why, with Try again, in place of index.html's loading line while the workbench isn't up. */
function failed(error: unknown) {
  console.error("[code] failed", error);
  const message = error instanceof Error ? error.message : String(error);
  if (site) post({ type: "code:seed-failed", message });
  const line = document.getElementById("loading");
  if (!line) return;
  const again = Object.assign(document.createElement("button"), { type: "button", textContent: "Try again", onclick: () => location.reload() });
  line.replaceChildren(`Code didn't start. ${message}`, again);
}

const opening = openStore();
// Its failure is shown once the page knows who runs it (below), not reported as unhandled meanwhile.
opening.catch(() => {});
// A file deleted in Alto takes its workspace with it. Deleting the app's last file erases the whole origin anyway.
// Set before any other Alto call, so the shell keeps the ids until these deletes are done (onLiveFileRemoved).
alto.onLiveFileRemoved(async (ids) => {
  const store = await opening;
  for (const id of ids) await remove(store, `/${id}`).catch(() => {});
});
try {
  const devHost = await devHostOf();
  const file = devHost ? undefined : await shell();
  site = file === "site";
  const db = await opening;

  if (!devHost) askForClipboardOnPaste();

  if (devHost) {
    // The folder its terminals' Linux mounts (options/store-port.ts).
    await ensureDirectory(db, DEV_HOST_FOLDER);
    await startWorkbench(db, undefined, [], devHost);
  } else if (file === "site") {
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
      post,
      failed,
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
} catch (error) {
  failed(error);
}
