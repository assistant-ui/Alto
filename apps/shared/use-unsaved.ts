// The words of a file's fields (alto-ui/shared-draft) that the file doesn't have: refused as too long, say. They are kept in
// this browser for the person alone (alto-ui/own-kept), and are in the field again on the next page, until the file has them.
import { useMemo, useState } from "react";
import { tellKeepsUnsent } from "../../packages/sdk/src/page/keeps-unsent";
import { UNSAVED } from "alto-ui/kept-names";
import { ownKept } from "alto-ui/own-kept";
import type { KeepsUnsaved, Unsaved } from "alto-ui/shared-draft";

/** What the person wrote in the fields of `file`, a LiveWorker, of the app or the part of it called `name`. Another one each time it is known whose words are here. `left` counts the times they signed out: no field shows theirs then. */
export function useUnsaved(name: string, file: string) {
  const prefix = `${name}${UNSAVED}${file}:`;
  const [known, hear] = useState(0);
  const [left, leave] = useState(0);
  const [own] = useState(() => ownKept({ left: () => leave((n) => n + 1), known: () => hear((n) => n + 1) }));
  return useMemo(() => {
    const signal = own.left;
    return {
      left,
      of: (id: string | number): KeepsUnsaved => ({
        left: signal,
        read: () => signal.aborted ? undefined : own.kept<Unsaved>(prefix + id),
        keep(words) {
          if (signal.aborted) return;
          if (words) tellKeepsUnsent();
          own.keep(prefix + id, words);
        },
      }),
      ids: () => own.keys(prefix),
    };
  }, [own, prefix, known, left]);
}
export type UnsavedWords = ReturnType<typeof useUnsaved>;
