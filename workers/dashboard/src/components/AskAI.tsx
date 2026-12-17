import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { Critter } from "./Critter";
import { Icon } from "./Icon";

/** A line of the conversation: what the person asked, what the assistant said, something it did, or why it stopped. */
export interface AskItem {
  kind: "user" | "assistant" | "did" | "error";
  text: string;
}

/**
 * The design system's AskAI, with a Critter for its face: a critter in the corner that opens an assistant in a floating
 * panel. It draws the conversation it is given; asking and answering are the page's (onSubmit).
 */
export function AskAI({ title, greeting, suggestions = [], items, busy, onSubmit, onStop, onNew, placeholder }: {
  /** What the assistant is called, for people who can't see the critter: the button's name and the panel's. */
  title: string;
  greeting: ReactNode;
  /** Questions offered under the greeting; picking one sends it. */
  suggestions?: string[];
  items: AskItem[];
  /** An answer is on its way: the send button becomes Stop. */
  busy: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
  /** Starts a new thread: the conversation is empty again, and an answer on its way is stopped. */
  onNew: () => void;
  placeholder: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  const shut = () => {
    if (root.current?.contains(document.activeElement)) root.current.querySelector<HTMLElement>(".ask-ai-trigger")?.focus();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && root.current?.contains(document.activeElement) && shut();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open]);
  // The newest line stays in view.
  useEffect(() => {
    if (open && body.current) body.current.scrollTop = body.current.scrollHeight;
  });

  const send = (value: string) => {
    if (busy || !value.trim()) return;
    onSubmit(value.trim());
    setText("");
  };

  return (
    <div ref={root} className="ask-ai" data-open={open ? "" : undefined}>
      <div className="ask-ai-panel" id={id} role="dialog" aria-label={title} inert={!open}>
        <div className="ask-ai-head">
          <Critter shape="orb" size={24} />
          <IconButton
            icon="add-01"
            label="New thread"
            tip="New thread"
            size="sm"
            onClick={() => {
              onNew();
              field.current?.focus();
            }}
          />
          <IconButton icon="cancel-01" label="Close" tip="Close" size="sm" onClick={shut} />
        </div>
        <div ref={body} className="ask-ai-body" aria-live="polite">
          {items.length === 0 ? (
            <div className="ask-ai-empty">
              <Critter shape="orb" size={56} />
              <p className="ask-ai-greeting">{greeting}</p>
              <div className="ask-ai-suggestions">
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            items.map((item, i) => (
              <p key={i} className={`ask-ai-${item.kind}`}>
                {item.kind === "did" && <Icon name="tick-02" size={14} />}
                {item.text}
              </p>
            ))
          )}
          {busy && <p className="ask-ai-working">Working…</p>}
        </div>
        <form
          className="ask-ai-foot"
          onSubmit={(e) => {
            e.preventDefault();
            send(text);
          }}
        >
          <textarea
            ref={field}
            rows={1}
            aria-label={placeholder}
            placeholder={placeholder}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send(text);
            }}
          />
          {busy ? (
            <IconButton icon="stop" label="Stop" size="sm" className="ask-ai-send" onClick={onStop} />
          ) : (
            <IconButton icon="arrow-up-02" label="Send" size="sm" className="ask-ai-send" type="submit" disabled={!text.trim()} />
          )}
        </form>
      </div>
      <button type="button" className="ask-ai-trigger" aria-label={title} aria-expanded={open} aria-controls={id} onClick={() => (open ? shut() : setOpen(true))}>
        <Critter shape="orb" size={48} />
      </button>
    </div>
  );
}
