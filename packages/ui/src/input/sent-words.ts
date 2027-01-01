// A field people type on in while its words are on their way (alto-ui/sent-words).
import { useRef, type ChangeEvent } from "react";
import { flushSync } from "react-dom";
import { midWord } from "./keys";

/**
 * Words that went from a field, while it has begun with them ever since (`saw`, at each change of it): what comes after
 * them is new. Once it began otherwise nobody can tell, also where it begins with them again: the next ones may be alike.
 */
export class SentWords {
  readonly words: string;
  #stand = true;
  constructor(words: string) {
    this.words = words;
  }
  /** Answers whether it still does. */
  saw(now: string): boolean {
    return (this.#stand &&= now.startsWith(this.words));
  }
  /** What was typed after them: the field's `now` without them, or all of it. */
  after(now: string): string {
    return this.saw(now) ? now.slice(this.words.length).trimStart() : now;
  }
}

/**
 * A field whose words stay until they were taken. Spread `field` on the input or textarea, and call `sending` as its words
 * go. It answers what to call once they were taken: they alone go then, and what was typed after them stays, with the
 * caret in it. `clear` sets what is `left`, for words that are kept elsewhere too; `was` is what the page had until then.
 */
export function useSentWords<F extends HTMLInputElement | HTMLTextAreaElement>(text: string, setText: (text: string) => void, clear: (left: string, was: string) => void = (left) => setText(left)) {
  const now = useRef(text);
  now.current = text;
  /** What was sent, and the field still begins with. */
  const sent = useRef(new Set<SentWords>());
  for (const one of sent.current) if (!one.saw(text)) sent.current.delete(one);
  /** There while a word is being composed in the field (Japanese, an accent), which a new value would break. Settles as it ends. */
  const composed = useRef<Promise<void>>(undefined);
  const end = useRef<() => void>(undefined);
  const ended = () => ((composed.current = undefined), end.current?.());
  const ref = useRef<F>(null);
  const sending = () => {
    const gone = new SentWords(text);
    sent.current.add(gone);
    return async () => {
      while (composed.current) await composed.current;
      const el = ref.current;
      // The field's own value: Firefox sends the last input of a composition after its end.
      const all = el?.value ?? now.current;
      const left = all === gone.words ? "" : gone.after(all);
      if (left === all) return;
      const by = all.length - left.length;
      const at = el && el === document.activeElement && ([el.selectionStart! - by, el.selectionEnd! - by, el.selectionDirection!] as const);
      // At once: a key before the next draw would bring the old words back.
      flushSync(() => clear(left, now.current));
      if (at) el.setSelectionRange(Math.max(0, at[0]), Math.max(0, at[1]), at[2]);
    };
  };
  const field = {
    ref,
    value: text,
    onChange: (e: ChangeEvent<F>) => {
      setText(e.target.value);
      // Told by each input, not by compositionstart: a phone's keyboard also starts on a word that is there, and Chrome sends no end where the field was set meanwhile.
      if (!midWord(e)) ended();
      else composed.current ??= new Promise((over) => (end.current = over));
    },
    onCompositionEnd: ended,
  };
  return { field, sending };
}
