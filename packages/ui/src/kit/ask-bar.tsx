import { ArrowUp02Icon, Mic01Icon, StopIcon } from "@hugeicons/core-free-icons";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { commitFirst, composing } from "../input/keys";
import { IconButton } from "./icon-button";
import "./ask-bar.css";

/** Where a person asks an assistant, or adds what a page is of (its `action` "Add"), at the foot of a page. Enter sends, Shift Enter starts a line. The words stay until an `onSend` that answers a promise says they were taken. `add`: what goes before the words, an `IconButton` or a `Menu` with one. `onSpeak`: a microphone, until there are words to send; it gets the field and what sets its words, for alto-ui/dictate, whose answer is `hearing` for as long as it listens. `onStop`: there while an answer comes, and stops it. `readOnly`: for a person who may not send now: words they had written stay to be read, and dictation ends. `words`, `onWords`: what is written, for a page that keeps it; without them it is the bar's own. */
export function AskBar({ label = "Ask anything", action = "Send", add, onSend, onSpeak, hearing, onStop, readOnly, words, onWords }: { label?: string; action?: string; add?: ReactNode; onSend: (text: string) => void | Promise<boolean>; onSpeak?: (field: HTMLTextAreaElement, write: (text: string) => void) => void; hearing?: { stop(): void; drop(): void }; onStop?: () => void; readOnly?: boolean; words?: string; onWords?: (words: string) => void }) {
  const [own, setOwn] = useState("");
  const text = words ?? own;
  const setText = onWords ?? setOwn;
  const now = useRef(text);
  now.current = text;
  /** The words on their way, so that they are sent once. */
  const going = useRef(false);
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
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || onStop || readOnly || going.current) return;
    hearing?.drop();
    const taken = onSend(text.trim());
    if (!taken) return setText("");
    going.current = true;
    // What was typed meanwhile stays too.
    void taken.then((yes) => yes && now.current === text && setText("")).finally(() => (going.current = false));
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
        onChange={(e) => setText(e.target.value)}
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
