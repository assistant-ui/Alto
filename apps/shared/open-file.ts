// Helpers for the Alto live file an app frame runs on: resolving the current file, or opening its LiveWorker.
import { alto, CloudError, type LiveFile, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";

/** This frame's file: its live file in Alto, or "dev" outside Alto (vite dev). */
export async function currentFile(): Promise<Pick<LiveFile, "id"> & Partial<Pick<LiveFile, "kind" | "actor">>> {
  const of = (file: LiveFile | undefined) => ({ id: file?.id ?? "primary", ...(file && { kind: file.kind }), ...(file?.actor && { actor: file.actor }) });
  try {
    return of(await alto.liveFile());
  } catch (e) {
    if (e instanceof CloudError && e.code === "no-shell") return { id: "dev" };
    // A lookup that failed inside Alto is asked again; another failure shows, never another file's data.
    return of(await alto.liveFile());
  }
}

export async function openAppFile(
  kind: string,
  missing = "Open this app from Alto's Home.",
): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind }))?.ids[0];
  } catch (e) {
    return { problem: `Open this app from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: missing };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}
