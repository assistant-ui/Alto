// A file's page that keeps what its file hasn't answered for the page after it (unstable_keepUnsent), and gives the
// person back the words of what the file doesn't take by then: nobody who typed them is there to hear of it.
import type { LiveWorker } from "@alto-os/sdk";
import { useWordNotes } from "alto-ui/removed-words";
import { useState } from "react";
import type { Statewire } from "statewire";
import { unstable_keepUnsent } from "../../packages/sdk/src/statewire/keep-unsent";

/** A file's commands as an assistant on its page gives them: no page after this one sends those, as they belong to a run that ends with it. `invoke`: useStatewire's. */
export const forAssistant = <C>(invoke: (protocol: string, method: string, params: unknown[], options: { localMeta: unknown }) => Promise<unknown>) =>
  new Proxy({}, { get: (_, method) => (...params: unknown[]) => invoke("default", String(method), params, { localMeta: "assistant" }) }) as C;

/**
 * `lost`: the words of such a command that aren't in the file, each by the thing they are for: refused, or with `answer`,
 * the file's, not done for that thing. A later one of the same thing takes the place of the one before.
 * `onFlush` is for cloudTransport, `keeps` for useStatewire, and the page shows `toasts`, each until it is closed.
 */
export function useKeepUnsent<C extends Statewire.Commands>(worker: LiveWorker, lost: (command: Statewire.CommandUpdate<C>, answer: unknown) => Record<string, string | undefined>) {
  // A command is first sent by the page that made it, as "enqueue". Any other that ends here was kept by a page before it.
  const [made] = useState(() => new Set<string>());
  const [notes] = useState(() => new Map<string, number>());
  const { toasts, say, close } = useWordNotes();
  return {
    toasts,
    close,
    onFlush: ({ commands, reason }: { commands: readonly { id: string }[]; reason: string }) => void (reason === "enqueue" && commands.forEach(({ id }) => made.add(id))),
    keeps: {
      storage: { session: unstable_keepUnsent(worker) },
      onCommandChange: (command: Statewire.CommandUpdate<C>) => {
        const { id, status, result, failure, localMeta } = command;
        if (status !== "settled" || localMeta !== undefined || (id && made.has(id)) || (failure && failure.fate !== "rejected")) return;
        const words = Object.entries(lost(command, failure ? undefined : (result ?? {}))).filter(([, text]) => text?.trim());
        // Refused with no words in it, it is said all the same, once for all of those.
        for (const [thing, text] of words.length || !failure ? words : [["", ""]]) {
          if (!notes.has(thing!)) notes.set(thing!, Math.random());
          say({ problem: true, text: "A change you made before you left couldn't be saved.", detail: failure && failure.code !== "not-found" ? failure.message : `Someone removed what it was in${failure ? "" : ", or there was no room for what each of you wrote"}.` }, text, notes.get(thing!));
        }
      },
    },
  };
}
