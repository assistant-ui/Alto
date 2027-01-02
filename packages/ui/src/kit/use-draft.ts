import { useEffect, useRef, useState } from "react";
import { onPageAway, onSigningOut } from "../storage/on-page-away";

/**
 * A field whose words are the file's: spread what it answers on an input or a textarea. They are saved as they are typed, or
 * with `typing: false` once it is left. Somebody else's change shows in it unless this person is in the middle of one, and
 * words that couldn't be saved stay. `save` answers whether it worked. `leaving`: the page is going, or hidden and may never
 * come back, so it has to be sent or kept before anything is waited for.
 */
export function useDraft(value: string, save: (text: string, leaving?: boolean) => Promise<boolean>, { typing = true, required = false } = {}) {
  const [draft, setDraft] = useState<{ text: string; dirty: boolean }>();
  // The same, for events between two draws: a page that goes is told so twice, and saves once.
  const held = useRef(draft);
  const put = (next: typeof draft) => setDraft((held.current = next));
  const sent = useRef<string>(undefined);
  useEffect(() => onSigningOut(() => {
    sent.current = undefined;
    put(undefined);
  }), []);
  const commit = (leaving = false) => {
    const text = held.current?.dirty ? held.current.text.trim() : undefined;
    if (text === undefined || text === sent.current || (required && !text)) return;
    sent.current = text;
    void save(text, leaving).then((kept) => {
      if (sent.current === text) sent.current = undefined;
      if (kept && held.current?.text.trim() === text) put({ ...held.current, dirty: false });
    });
  };
  const latest = useRef(commit);
  latest.current = commit;
  useEffect(() => {
    if (!typing || !draft?.dirty) return;
    const soon = setTimeout(() => latest.current(), 600);
    return () => clearTimeout(soon);
  }, [typing, draft]);
  // Gone with its panel: what is in it is saved first.
  useEffect(() => () => latest.current(), []);
  // So too as the page goes, when no pause and no blur comes any more, or is hidden, as a phone ends such a page without a
  // word; before what sends or keeps the page's changes hears it.
  useEffect(() => onPageAway(() => latest.current(true), undefined, true), []);
  return {
    value: draft && (draft.dirty || draft.text.trim() === value) ? draft.text : value,
    onChange: (e: { target: { value: string } }) => put({ text: e.target.value, dirty: true }),
    onBlur: () => {
      commit();
      const now = held.current;
      put(now?.dirty && (now.text.trim() || !required) ? now : undefined);
    },
  };
}
