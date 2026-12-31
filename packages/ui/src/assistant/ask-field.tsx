// The one line that asks the assistant about something on the page, standing at it: words that are selected, or what it
// changed itself (Flag). The words stay marked (the CSS Custom Highlight API), as the browser marks them only while the page has the focus.
import { ArrowUp02Icon, Mic01Icon, StopIcon } from "@hugeicons/core-free-icons";
import { canDictate, dictate, type MayRestart } from "./dictate";
import { IconButton } from "../kit";
import { commitFirst, composing, escapes } from "../input/keys";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import "./ask-field.css";

/** What is asked about: its words as they read, the blocks they are in, and where they stand (none for blocks picked whole, which stay picked). */
export type Asked = { quote: string; ids: string[]; range?: Range };
const MARK = "asked";

/** `label`: what it is for, which it says while it is empty. `style`: its `top`, and `--x`, the middle it is centred on. `busy`: another message is being answered, and this one waits for that. `onClose`: `back` is for the keyboard, which goes back to the page. `onProblem`: why dictation is over, in words. `mayRestart`: the app's word on what is only on its page, before it starts again for the microphone. `onRestart`: the page starts again to have the microphone, with these words in the field, which are its `first` when it is back. */
export function AskField({ about, first = "", label, busy, style, onAsk, onClose, onProblem, mayRestart, onRestart }: { about?: Asked; first?: string; label: string; busy: boolean; style: CSSProperties; onAsk: (words: string) => void; onClose: (back?: boolean) => void; onProblem: (why: string) => void; mayRestart: MayRestart; onRestart: (words: string) => void }) {
  const [words, setWords] = useState(first);
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const range = about?.range;
  useLayoutEffect(() => {
    if (range && typeof Highlight !== "undefined") CSS.highlights?.set(MARK, new Highlight(range));
    field.current!.focus({ preventScroll: true });
    field.current!.setSelectionRange(first.length, first.length);
    return () => void CSS.highlights?.delete(MARK);
  }, [range]);
  // A press or the focus anywhere else is about something else.
  useEffect(() => {
    const away = (e: Event) => !form.current?.contains(e.target as Node) && close.current();
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("focusin", away);
    return () => (document.removeEventListener("pointerdown", away, true), document.removeEventListener("focusin", away));
  }, []);
  // Dictation, as in the chat: what is said goes after what is in the field, until the person types.
  const [hearing, setHearing] = useState<{ stop(): void; drop(): void }>();
  const answering = useRef(busy);
  answering.current = busy;
  const may = useRef(mayRestart);
  may.current = mayRestart;
  const latest = useRef(words);
  latest.current = words;
  const speak = () =>
    setHearing(
      dictate({
        // A text input always has a selection: only other kinds have none.
        into: field.current as HTMLInputElement & { selectionStart: number; selectionEnd: number },
        write: setWords,
        ended: (why) => (setHearing(undefined), why && onProblem(why)),
        answering: () => answering.current,
        mayRestart: () => may.current(),
        onRestart: () => void (form.current && onRestart(latest.current)),
      }),
    );
  useEffect(() => () => hearing?.stop(), [hearing]);
  // The newest words said stay in sight in the one line.
  useLayoutEffect(() => {
    if (hearing) field.current!.scrollLeft = field.current!.scrollWidth;
  }, [hearing, words]);
  const ask = () => {
    if (!words.trim() || busy) return;
    hearing?.drop();
    onAsk(words.trim());
  };
  return (
    <form
      ref={form}
      className="field floats ask-field"
      aria-label={label}
      style={style}
      onSubmit={(e) => (e.preventDefault(), ask())}
      onKeyDown={(e) => {
        if (escapes(e)) return e.preventDefault(), e.stopPropagation(), onClose(true);
        // The button's own Enter is a press of it.
        if (e.key !== "Enter" || e.target !== field.current || composing(e) || commitFirst(e)) return;
        e.preventDefault();
        ask();
      }}
    >
      <input ref={field} aria-label={label} placeholder={hearing ? "Listening" : label} autoComplete="off" enterKeyHint="send" value={words} onChange={(e) => setWords(e.target.value)} />
      {canDictate && <IconButton swap icon={hearing ? StopIcon : Mic01Icon} label={hearing ? "Stop dictation" : "Dictate"} className={hearing && "is-hearing"} onClick={hearing ? () => hearing.stop() : speak} />}
      <IconButton type="submit" icon={ArrowUp02Icon} label={busy ? "Wait for the last answer" : "Ask"} className="send" disabled={busy || !words.trim()} />
    </form>
  );
}
