// The next note as it is typed, until it is added: kept in this browser for its person alone (alto-ui/own-kept), so a
// page that starts again has it.
import { ownKept } from "alto-ui/own-kept";
import { useEffect, useRef, useState } from "react";

/** The next note's words in `file`, for an AskBar. `add` answers whether they were taken. `notes`: the file's, as another window may have added these words. */
export function useDraft(file: string, notes: unknown, add: (text: string) => Promise<boolean>) {
  const key = `baseline:note:${file}`;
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
    if (offered.current && offered.current === shown.current && own.kept(key) === undefined) show("");
  }, [notes]);
  return {
    words,
    onWords(text: string) {
      if (text.trim()) own.keep(key, text);
      else drop();
      show(text);
    },
    async onSend(text: string) {
      // On its way it isn't offered again, so it can't be added twice.
      offered.current = "";
      drop();
      const taken = await add(text);
      if (!taken && shown.current.trim() && own.kept(key) === undefined) own.keep(key, shown.current);
      return taken;
    },
  };
}
