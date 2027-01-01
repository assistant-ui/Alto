// The next note as it is typed, until it is added, and what was written in a note and isn't in the file, as where it is too
// long: kept in this browser for its person alone (alto-ui/own-kept), so a page that starts again has it.
import { ownKept } from "alto-ui/own-kept";
import type { KeepsUnsaved, Unsaved } from "alto-ui/shared-draft";
import { useEffect, useMemo, useRef, useState } from "react";

/** Words that were sent and not answered, the id they went under, and the newest note there was. */
type Tried = { text: string; id: string; after: number };

/**
 * The next note's words in `file`, for an AskBar. `add` answers whether they were taken, under an id that is the same
 * when these words are sent again, also by a later page. `notes`: the file's, as another window may have added these words.
 */
export function useDraft(file: string, notes: { id: number; text: string }[] | undefined, add: (text: string, id: string) => Promise<boolean>) {
  const key = `baseline:note:${file}`;
  const triedKey = `${key}:tried`;
  const listed = useRef(notes);
  listed.current = notes;
  /** Whether the file has the words after all. */
  const added = (tried?: Tried) => !!tried && !!listed.current?.some((note) => note.id > tried.after && note.text === tried.text);
  const [words, show] = useState("");
  const shown = useRef(words);
  shown.current = words;
  /** What was kept, as it is shown: until it is typed in here, it may be another window's. */
  const offered = useRef("");
  const read = () => (offered.current = own.kept<string>(key) ?? "");
  const [own] = useState(() => ownKept({ left: () => show(read()), known: () => show((now) => now || read()) }));
  // Another window's words, written since, stay.
  const drop = () => own.kept(key) === shown.current && own.keep(key, undefined);
  useEffect(() => {
    const tried = own.kept<Tried>(triedKey);
    if (added(tried)) {
      // Another window's words, or what this one has instead, stay.
      const is = (words?: string) => words?.trim() === tried!.text;
      own.keep(triedKey, undefined);
      if (is(own.kept(key))) own.keep(key, undefined);
      if (is(shown.current)) show("");
    }
    if (offered.current && offered.current === shown.current && own.kept(key) === undefined) show("");
  }, [notes, words]);
  return {
    words,
    onWords(text: string) {
      own.keep(triedKey, undefined);
      // The bar takes the sent words off the start: nothing is typed then, so another window's words, written since, stay.
      if (text.trim() && (!shown.current.endsWith(text) || (own.kept(key) ?? shown.current) === shown.current)) own.keep(key, text);
      else drop();
      show(text);
    },
    async onSend(text: string) {
      // On its way it isn't offered again, so it can't be added twice.
      offered.current = "";
      drop();
      const before = own.kept<Tried>(triedKey);
      own.keep(triedKey, undefined);
      const tried = before?.text === text ? before : { text, id: crypto.randomUUID(), after: Math.max(0, ...(listed.current ?? []).map((note) => note.id)) };
      if ((await add(text, tried.id)) || added(tried)) return true;
      if (shown.current.trim() && own.kept(key) === undefined) {
        own.keep(key, shown.current);
        if (shown.current.trim() === text) own.keep(triedKey, tried);
      }
      return false;
    },
  };
}

/** What the person wrote in the notes of `file` that it doesn't have. Another one each time it is known whose words are here. `left` counts the times they signed out: no note shows theirs then. */
export function useUnsaved(file: string) {
  const prefix = `baseline:unsaved:${file}:`;
  const [known, hear] = useState(0);
  const [left, leave] = useState(0);
  const [own] = useState(() => ownKept({ left: () => leave((n) => n + 1), known: () => hear((n) => n + 1) }));
  return useMemo(
    () => ({
      left,
      of: (id: number): KeepsUnsaved => ({ read: () => own.kept<Unsaved>(prefix + id), keep: (words) => own.keep(prefix + id, words) }),
      ids: () => own.keys(prefix).map(Number),
    }),
    [own, prefix, known, left],
  );
}
