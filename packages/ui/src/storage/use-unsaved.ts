// The words of a file's fields (alto-ui/shared-draft) that the file doesn't have: refused as too long, say. They are kept in
// this browser for the person alone (own-kept.ts), and are in the field again on the next page, until the file has them.
import { useMemo, useState } from "react";
import { ownKept } from "./own-kept";
import type { KeepsUnsaved, Unsaved } from "./shared-draft";

/** What the person wrote under the keys that start with `prefix`, which names the app and the file. Another one each time it is known whose words are here. `left` counts the times they signed out: no field shows theirs then. */
export function useUnsaved(prefix: string) {
  const [known, hear] = useState(0);
  const [left, leave] = useState(0);
  const [own] = useState(() => ownKept({ left: () => leave((n) => n + 1), known: () => hear((n) => n + 1) }));
  return useMemo(
    () => ({
      left,
      of: (id: string | number): KeepsUnsaved => ({ read: () => own.kept<Unsaved>(prefix + id), keep: (words) => own.keep(prefix + id, words) }),
      ids: () => own.keys(prefix),
    }),
    [own, prefix, known, left],
  );
}
export type UnsavedWords = ReturnType<typeof useUnsaved>;
