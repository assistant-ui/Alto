import { alto, CloudError, type LiveFile, type LiveWorker } from "@alto-os/sdk";
import { beginning, draftOf, forgetAll, leftOf, madeForKept, openFile, startsHere, type Begun, type LeftSent } from "alto-ui/begun";
import { errorText } from "alto-ui/error-text";
import { unsentKey } from "alto-ui/kept-names";
import { forgetMove } from "alto-ui/move-in";

export type LiveBoardFile = {
  worker: LiveWorker;
  /** Its id here where it starts on this page, is a draft made without an account, or has changes left by such a page (leftOf). */
  file?: string;
  /** The file isn't made before the first change to it (alto-ui/begun). */
  begun?: Begun;
  /** It begins for somebody Alto knows no account of. */
  guest?: boolean;
  /** It is, or begins as, a draft made without an account. */
  draft?: boolean;
  /** What a page before this one did that the file doesn't have. */
  left?: LeftSent[];
  /** Where this browser keeps boards that move into it. */
  moveIn: string[];
};
export type BoardFile = LiveBoardFile | { local: string; id?: string } | { problem: string };

/** Where this browser keeps the board of the device file `id`, or with none the signed-out one. */
const boardKey = (storageKey: string, id?: string) => (id ? `${storageKey}:${id}` : storageKey);

/**
 * Deletes what this browser keeps of the boards on this device that the person deleted in Alto, which Alto names at the
 * app's next launch. Called before the app's first Alto call, so Alto names them again until this is done.
 * `drop`: takes out what the app keeps beside a board, by the board's key.
 */
export function dropDeleted(storageKey: string, drop?: (key: string) => void) {
  alto.onLiveFileRemoved((ids) => {
    for (const id of ids) {
      const key = boardKey(storageKey, id);
      localStorage.removeItem(key);
      for (const name of Object.keys(localStorage)) if (name.startsWith(unsentKey(id))) localStorage.removeItem(name);
      forgetMove(key);
      drop?.(key);
    }
  });
}

export async function openBoard(kind: string, options: {
  /** Base localStorage key for browser-kept boards (`<key>` signed out, `<key>:<id>` for a device file). */
  storageKey: string;
  hasKept(key: string, id: string): boolean;
  /** Keys to move into an owned cloud file; defaults to this file's key and the signed-out key when present. */
  moveIn?(prefix: string): string[];
}): Promise<BoardFile | undefined> {
  const localKey = (id?: string) => boardKey(options.storageKey, id);
  let file: LiveFile | undefined;
  let id: string | undefined;
  try {
    file = await alto.liveFile();
    if (startsHere(file)) {
      if (!options.hasKept(localKey(file.id), file.id)) {
        const begun = beginning(file, kind);
        return { worker: begun.worker, file: file.id, begun, guest: file.unmade === true, draft: file.unmade === true, left: leftOf(file.id, true), moveIn: [] };
      }
      id = await madeForKept(file, kind);
    }
    if (!id && file && !file.actor) return { local: localKey(file.id), id: file.id };
    id ??= file?.actor ?? (await alto.files.open({ kind }))?.ids[0];
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out") return { local: localKey() };
    return { problem: `Open this app from Alto. (${errorText(e)})` };
  }
  if (!id) return;

  // Once a file is named, a failed open must never substitute a local board for it.
  try {
    const draft = draftOf(file);
    // An account's by now, perhaps.
    if (file && !draft) forgetAll(file.id);
    const worker = await openFile(id, draft);
    const left = file && leftOf(file.id);
    const moveIn = !draft && worker.roles.includes("owner")
      ? options.moveIn
        ? options.moveIn(options.storageKey)
        : [...(file?.id ? [localKey(file.id)] : []), options.storageKey].filter((key) => localStorage.getItem(key))
      : [];
    return { worker, file: draft ?? (left?.length ? file?.id : undefined), draft: !!draft, left, moveIn };
  } catch (e) {
    return { problem: errorText(e) };
  }
}
