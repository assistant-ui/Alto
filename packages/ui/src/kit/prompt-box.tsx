import { ArrowUp02Icon, Mic01Icon } from "@hugeicons/core-free-icons";
import { memo, useRef, useState, type ReactNode } from "react";
import { wordsIn } from "../input/field-words";
import { commitFirst, composing } from "../input/keys";
import { IconButton } from "./icon-button";
import "./prompt-box.css";

// What is written is the browser's from then on, so it is drawn once.
const Start = memo(({ children }: { children: ReactNode }) => children, () => true);

/** Where a person writes what they want done, with room for a few lines. `children`: what is written there to start with, which may name apps with `AppName`. Enter sends, Shift Enter starts a line. `add`: what goes at the other end, such as a `Menu` on an `IconButton`. */
export function PromptBox({ label = "Say what you want done", children, add, onSend, onSpeak }: { label?: string; children?: ReactNode; add?: ReactNode; onSend: (text: string) => void; onSpeak?: () => void }) {
  const field = useRef<HTMLDivElement>(null);
  const [empty, setEmpty] = useState(!children);
  const read = () => wordsIn(field.current!).trim();
  const send = () => {
    const text = read();
    if (text) onSend(text);
  };
  return (
    <div className="prompt-box" onMouseDown={(e) => e.target === e.currentTarget && (e.preventDefault(), field.current!.focus())}>
      <div
        ref={field}
        className="prompt-field"
        role="textbox"
        aria-multiline
        aria-label={label}
        data-label={empty ? label : undefined}
        contentEditable="plaintext-only"
        translate="no"
        suppressContentEditableWarning
        onInput={() => setEmpty(!read())}
        onKeyDown={(e) => {
          if (composing(e) || e.key !== "Enter" || e.shiftKey || commitFirst(e)) return;
          e.preventDefault();
          send();
        }}
      >
        <Start>{children}</Start>
      </div>
      <div className="prompt-foot">
        {add}
        <span />
        {onSpeak && <IconButton icon={Mic01Icon} label="Dictate" size={20} onClick={onSpeak} />}
        <IconButton icon={ArrowUp02Icon} label="Send" className="send" disabled={empty} onClick={send} />
      </div>
    </div>
  );
}
