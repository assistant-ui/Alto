// A file's page that keeps what its file hasn't answered for the page after it (unstable_keepUnsent), and gives the
// person back the words of what the file doesn't take by then: nobody who typed them is there to hear of it.
import type { LiveWorker } from "@alto-os/sdk";
import type { BlocksEdit } from "alto-ui/lay-blocks";
import { useWordNotes } from "alto-ui/removed-words";
import { useState } from "react";
import type { Statewire, StatewireClient } from "statewire";
import { KEPT_COMMAND, unstable_keepUnsent, type Join } from "../../packages/sdk/src/statewire/keep-unsent";

/**
 * Whether a page before this one made the command. Where every key is a command, the page draws none of those: the file
 * has them in a moment, and one after the other over what it has, a long stretch of typing would hold the page up.
 */
export const isFromBefore = ({ localMeta }: StatewireClient.OptimisticContext) => localMeta === KEPT_COMMAND;

/** A file's commands for what no page after this one sends: an assistant's changes, which belong to a run that ends with the page. `invoke`: useStatewire's. */
export const notKept = <C>(invoke: (protocol: string, method: string, params: unknown[], options: { localMeta: unknown }) => Promise<unknown>) =>
  new Proxy({}, { get: (_, method) => (...params: unknown[]) => invoke("default", String(method), params, { localMeta: "not kept" }) }) as C;

/** Typing on in one block sends it whole with every key (alto-ui/lay-blocks): as one, it is the block as it is last, changed from what it was first. */
export const joinTyping: Join = ([first], [then]) => {
  const one = (edit: BlocksEdit<{ id: string }>) => Object.keys(edit).length === 2 && edit.put?.length === 1 && edit.from?.length === 1;
  return one(first) && one(then) && JSON.stringify(first.put) === JSON.stringify(then.from) ? [{ put: then.put, from: first.from }] : undefined;
};

/**
 * People read which apps do this in the guide on going offline (04-devices.md), which names every caller: add a new one there.
 *
 * Not for Images or Sheets: there a late change takes the place of what somebody else wrote meanwhile, in a mark or a cell.
 *
 * `lost`: the words of such a command that aren't in the file, each by the thing they are for: refused, or with `answer`,
 * the file's, not done for that thing. True for one left undone with no words to copy. Undefined for one that changes nothing. A later one of the same thing from the same tab takes the place of the one before.
 * `keeps` is for useStatewire, and the page shows `toasts` (the kit's Toasts).
 */
export function useKeepUnsent<C extends Statewire.Commands>(worker: LiveWorker, lost: (command: Statewire.CommandUpdate<C>, answer: Awaited<ReturnType<C[keyof C]>> | undefined) => Record<string, string | undefined> | true | undefined, join?: Join) {
  const [notes] = useState(() => new Map<string, number>());
  const { toasts, say, close } = useWordNotes();
  function answered(command: Statewire.CommandUpdate<C>, place = "") {
    const { status, result, failure, localMeta } = command;
    if (status !== "settled" || localMeta !== KEPT_COMMAND || (failure && failure.fate !== "rejected")) return;
    const not = lost(command, failure ? undefined : ((result ?? {}) as Awaited<ReturnType<C[keyof C]>>));
    if (!not) return;
    const words = not === true ? [["", ""]] : Object.entries(not).filter(([, text]) => text?.trim());
    // Refused with no words in it, it is said all the same, once for all of those.
    for (const [thing, text] of words.length || !failure ? words : [["", ""]]) {
      const key = thing ? JSON.stringify([place, thing]) : "";
      if (!notes.has(key)) notes.set(key, Math.random());
      say({ problem: true, text: "A change you made before you left couldn't be saved.", detail: failure && !["not-found", "conflict"].includes(failure.code ?? "") ? failure.message : "Someone changed or removed it meanwhile." }, text, notes.get(key));
    }
  }
  return {
    toasts,
    close,
    keeps: {
      storage: { session: unstable_keepUnsent(worker, join, answered) },
      onCommandChange: (command: Statewire.CommandUpdate<C>) => answered(command),
    },
  };
}
