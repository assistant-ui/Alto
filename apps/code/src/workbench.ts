// Starts Code-OSS's workbench (public/vscode/, built by workbench/build.ts) through its embedder API, with the options
// options.ts collects, on a workspace on this device.
import type { DevHost } from "./devhost";
import { type WorkbenchApi, workbenchOptions } from "./options";
import { READY_COMMAND, SCHEME } from "./store";

/** Where workbench/build.ts puts the workbench in the bundle. */
const ROOT = "/vscode/";

/** What the page can do with a started workbench: `run` starts debugging as F5 does and has the dev host run `command`. */
export interface Workbench {
  run(command: string): Promise<void>;
}

/**
 * Starts the workbench on the workspace folder `folder` and opens `open` (paths in it), the first focused. As the
 * runner's Extension Development Host (`devHost`), it opens no folder and runs that extension, and its `run` command
 * once the extension is up.
 */
export async function startWorkbench(db: IDBDatabase, folder: string | undefined, open: string[] = [], devHost?: DevHost): Promise<Workbench> {
  const globals = globalThis as { _VSCODE_FILE_ROOT?: string };
  globals._VSCODE_FILE_ROOT = new URL(`${ROOT}out/`, location.href).href;
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = `${ROOT}out/vs/workbench/workbench.web.main.internal.css`;
  document.head.append(css);
  // English strings, which the workbench reads from a global this module sets.
  await import(/* @vite-ignore */ `${ROOT}out/nls.messages.js`);
  const vscode = (await import(/* @vite-ignore */ `${ROOT}out/vs/workbench/workbench.web.main.internal.js`)) as WorkbenchApi;

  const folderUri = vscode.URI.from({ scheme: SCHEME, path: `/${folder}` });
  let pendingRun: string | undefined;
  const takeRun = () => {
    const command = pendingRun;
    pendingRun = undefined;
    return command;
  };
  document.getElementById("loading")?.remove();
  vscode.create(document.body, workbenchOptions({ vscode, db, folder, folderUri, devHost, takeRun }));
  const workbench: Workbench = {
    async run(command) {
      pendingRun = command;
      await vscode.commands.executeCommand("workbench.action.debug.start");
    },
  };

  // Executing a contributed command activates its extension and waits for it to register the command.
  if (devHost?.run) await vscode.commands.executeCommand(devHost.run);
  if (!open.length) return workbench;
  // Running the extension's command activates it if need be and waits until it's registered, so the file system is.
  await vscode.commands.executeCommand(READY_COMMAND);
  // _workbench.open is the command behind vscode.open that resolves once the editor is open. The first file goes last,
  // so it ends up active and focused; the rest open as tabs behind it, in order.
  const [first, ...rest] = open;
  for (const path of rest) await vscode.commands.executeCommand("_workbench.open", vscode.URI.joinPath(folderUri, path), [undefined, { pinned: true, preserveFocus: true }]);
  if (first) await vscode.commands.executeCommand("_workbench.open", vscode.URI.joinPath(folderUri, first), [undefined, { pinned: true, index: 0 }]);
  return workbench;
}
