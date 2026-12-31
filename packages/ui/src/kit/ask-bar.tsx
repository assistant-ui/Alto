import { ArrowUp02Icon, Mic01Icon, StopIcon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { commitFirst, composing, midWord } from "../input/keys";
import { IconButton } from "./icon-button";
import "./ask-bar.css";

/** Where a person asks an assistant, or adds what a page is of (its `action` "Add"), at the foot of a page. Enter sends, Shift Enter starts a line. The words stay until an `onSend` that answers a promise says they were taken: then they go, and what was typed after them stays. `add`: what goes before the words, an `IconButton` or a `Menu` with one. `onSpeak`: a microphone, until there are words to send; it gets the field and what sets its words, for alto-ui/dictate, whose answer is `hearing` for as long as it listens. `onStop`: there while an answer comes, and stops it. `readOnly`: for a person who may not send now: words they had written stay to be read, and dictation ends. `words`, `onWords`: what is written, for a page that keeps it; without them it is the bar's own. */
export function AskBar({ label = "Ask anything", action = "Send", add, onSend, onSpeak, hearing, onStop, readOnly, words, onWords }: { label?: string; action?: string; add?: ReactNode; onSend: (text: string) => void | Promise<boolean>; onSpeak?: (field: HTMLTextAreaElement, write: (text: string) => void) => void; hearing?: { stop(): void; drop(): void }; onStop?: () => void; readOnly?: boolean; words?: string; onWords?: (words: string) => void }) {
  const [own, setOwn] = useState("");
  const text = words ?? own;
  const setText = onWords ?? setOwn;
  const now = useRef(text);
  now.current = text;
  /** The words on their way, so that they are sent once. */
  const going = useRef(false);
  /** What was sent, while the field has begun with it ever since: what comes after it is new. */
  const sent = useRef("");
  if (!text.startsWith(sent.current)) sent.current = "";
  /** There while a word is being composed in the field (Japanese, an accent), which a new value would break. Settles as it ends. */
  const composed = useRef<Promise<void>>(undefined);
  const end = useRef<() => void>(undefined);
  const ended = () => ((composed.current = undefined), end.current?.());
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [text]);
  // Dictation writes into the field itself, read-only or not.
  useEffect(() => {
    if (readOnly) hearing?.drop();
  }, [readOnly, hearing]);
  /** Takes `gone`, words that were taken, out of the field: what was typed after them stays, with the caret in it. */
  const clear = async (gone: string) => {
    while (composed.current) await composed.current;
    const el = field.current;
    // The field's own value: Firefox sends the last input of a composition after its end.
    const all = el?.value ?? now.current;
    // Changed meanwhile, all of it stays: nobody can tell what is new.
    if (!all.startsWith(gone) || (!sent.current && all !== gone)) return;
    const left = all.slice(gone.length).trimStart();
    const by = all.length - left.length;
    const at = el && el === document.activeElement && ([el.selectionStart - by, el.selectionEnd - by, el.selectionDirection] as const);
    // At once: a key before the next draw would bring the old words back.
    flushSync(() => setText(left));
    if (at) el.setSelectionRange(Math.max(0, at[0]), Math.max(0, at[1]), at[2]);
  };
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || onStop || readOnly || going.current) return;
    hearing?.drop();
    const taken = onSend(text.trim());
    if (!taken) return setText("");
    going.current = true;
    sent.current = text;
    void taken.then((yes) => (yes ? clear(text) : undefined)).finally(() => (going.current = false));
  };
  if (readOnly && !text.trim()) return null;
  return (
    <form className="ask-bar" onSubmit={send}>
      {(!readOnly && add) || <span />}
      <textarea
        ref={field}
        rows={1}
        aria-label={label}
        placeholder={hearing ? "Listening" : label}
        value={text}
        readOnly={readOnly}
        onChange={(e) => {
          setText(e.target.value);
          // Told by each input, not by compositionstart: a phone's keyboard also starts on a word that is there, and Chrome sends no end where the field was set meanwhile.
          if (!midWord(e)) ended();
          else composed.current ??= new Promise((over) => (end.current = over));
        }}
        onCompositionEnd={ended}
        onKeyDown={(e) => {
          if (composing(e) || e.key !== "Enter" || e.shiftKey) return;
          if (!commitFirst(e)) (e.preventDefault(), send());
        }}
      />
      {onStop ? (
        <IconButton icon={StopIcon} label="Stop" size={12} className="send is-stop" onClick={onStop} />
      ) : hearing ? (
        <IconButton icon={StopIcon} label="Stop dictation" className="is-hearing" onClick={() => hearing.stop()} />
      ) : text.trim() || !onSpeak ? (
        <IconButton type="submit" icon={ArrowUp02Icon} label={action} className="send" disabled={readOnly || !text.trim()} />
      ) : (
        <IconButton icon={Mic01Icon} label="Dictate" size={20} onClick={() => onSpeak(field.current!, setText)} />
      )}
    </form>
  );
}
