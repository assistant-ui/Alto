// Starts Code-OSS's workbench (public/vscode/, built by workbench/build.ts) through its embedder API, with the options
// options.ts collects, on a workspace on this device.
import type { DevHost } from "./devhost";
import { type WorkbenchApi, workbenchOptions } from "./options";
import { READY_COMMAND, SCHEME } from "./store";

/** Where workbench/build.ts puts the workbench in the bundle. */
const ROOT = "/vscode/";

/**
 * Starts the workbench on the workspace folder `folder` and opens `open` (paths in it), the first focused. As the
 * runner's Extension Development Host (`devHost`), it opens no folder and runs that extension.
 */
export async function startWorkbench(db: IDBDatabase, folder: string | undefined, open: string[] = [], devHost?: DevHost): Promise<void> {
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
  vscode.create(document.body, workbenchOptions({ vscode, db, folder, folderUri, devHost }));

  if (!open.length) return;
  // Running the extension's command activates it if need be and waits until it's registered, so the file system is.
  await vscode.commands.executeCommand(READY_COMMAND);
  // _workbench.open is the command behind vscode.open that resolves once the editor is open. The first file goes last,
  // so it ends up active and focused; the rest open as tabs behind it, in order.
  const [first, ...rest] = open;
  for (const path of rest) await vscode.commands.executeCommand("_workbench.open", vscode.URI.joinPath(folderUri, path), [undefined, { pinned: true, preserveFocus: true }]);
  if (first) await vscode.commands.executeCommand("_workbench.open", vscode.URI.joinPath(folderUri, first), [undefined, { pinned: true, index: 0 }]);
}
