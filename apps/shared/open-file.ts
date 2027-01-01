// Helpers for the Alto live file an app frame runs on: resolving the current file, or opening its LiveWorker.
import { alto, CloudError, type LiveFile, type LiveWorker } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { isRetryable } from "alto-ui/retry";
import type { MouseEvent } from "react";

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

/** The file's LiveWorker, or why there is none. `retry`, where that may work, opens the same file again, or looks it up again where that failed. */
export type Opened = { worker?: LiveWorker; problem?: string; retry?: () => Promise<Opened> };

export async function openAppFile(
  kind: string,
  missing = "Open this app from Alto's Home.",
): Promise<Opened> {
  let id: string | undefined;
  let found = false;
  try {
    const file = await alto.liveFile();
    found = true;
    id = file?.actor ?? (await alto.files.open({ kind }))?.ids[0];
  } catch (e) {
    // Only a failed lookup runs it all again: nothing was picked or made yet.
    return { problem: `Open this app from Alto. (${errorText(e)})`, retry: !found && isRetryable(e) ? () => openAppFile(kind, missing) : undefined };
  }
  if (!id) return { problem: missing };
  return openById(id);
}

/**
 * Opens file `id`; `said` words a failure. Only the open is tried again: asking Alto for the file again could show a
 * picker, or make a second file.
 */
export async function openById(id: string, said: (e: unknown) => string = errorText): Promise<Opened> {
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: said(e), retry: isRetryable(e) ? () => openById(id, said) : undefined };
  }
}

/** The click of a failed open's Try again: the button is disabled until `retry` answers, so one open runs at a time. */
export const tryAgain = (retry: () => Promise<Opened>, show: (next: Opened) => void) => ({ currentTarget: button }: MouseEvent<HTMLButtonElement>) => {
  // Disabled here and not by a render, so a second click that comes at once does nothing either.
  button.disabled = true;
  void retry().then((next) => {
    button.disabled = false;
    // A disabled button loses the focus: it goes back to who pressed it with the keyboard.
    if (document.activeElement === document.body) button.focus();
    show(next);
  });
};
