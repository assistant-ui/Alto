// The assistant's chat (assistant.ts), after aiellie.apps' Decks (its chat.tsx): a bubble in the window's lower right
// corner, and once it is pressed a card there with what was said and a field to write in. What is said is the
// assistant's, so the card goes on where it was left, and the bubble says when it works or has answered meanwhile.
import { alto } from "@alto-os/sdk";
import { ArrowUp02Icon, BubbleChatIcon, MinusSignIcon, PencilEdit02Icon, StopIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { Icon, IconButton, keep, Notice, ShimmerText, Tip, Trace, TraceStep } from "alto-ui/kit";
import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isBusy, useAssistant, type Assistant, type Part, type Turn } from "./assistant";
import "./chat.css";

/** The highest the field gets before it scrolls. */
const FIELD = 132;

/** What to ask first, for a page with nothing on it, one with writing, and one that is only read. */
const STARTS = {
  blank: ["Draft a project plan", "Write meeting notes to fill in", "Make a packing list for a week away", "Outline a blog post"],
  written: ["Summarize this page", "Fix the spelling and grammar", "Make it shorter", "Suggest a title and an icon"],
  read: ["Summarize this page", "What are the main points?", "Explain this simply"],
};

/** `blank`: the page has nothing on it yet. `canEdit`: the person can change it, so the assistant can. */
export const Chat = memo(function Chat({ assistant, canEdit, blank }: { assistant: Assistant; canEdit: boolean; blank: boolean }) {
  const open = useAssistant(assistant, (a) => a.open);
  const said = useAssistant(assistant, (a) => a.turns.length > 0);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const news = useAssistant(assistant, (a) => a.news);
  // The keyboard goes where the chat's new shape is, after a key; a press of the mouse leaves it be.
  const focus = useRef(false);
  const bubble = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!open && focus.current) bubble.current?.focus();
    focus.current = false;
  }, [open]);
  if (!open)
    return (
      <Tip label={busy ? "The assistant is working" : "Ask the assistant"} side="left">
        <button ref={bubble} type="button" className="chat-bubble" aria-label={busy ? "Open chat: the assistant is working" : news ? "Open chat: the assistant has answered" : "Open chat"} onClick={() => assistant.set({ open: true, news: false })}>
          <Icon name={BubbleChatIcon} size={20} />
          {(busy || news) && <span className="chat-news">{busy && <span className="spin chat-spin" />}</span>}
        </button>
      </Tip>
    );
  const away = (keys: boolean) => {
    focus.current = keys;
    assistant.set({ open: false });
  };
  return (
    <section
      className="chat"
      role="dialog"
      aria-label="Assistant"
      onKeyDown={(e) => {
        if (!escapes(e) || e.defaultPrevented) return;
        e.preventDefault();
        away(true);
      }}
    >
      <header className="chat-head">
        <span className="chat-title">Assistant</span>
        {busy && <span className="spin chat-spin" role="status" aria-label="Working" />}
        {said && <IconButton icon={PencilEdit02Icon} label="New chat" side="top" onClick={() => assistant.clear()} />}
        <IconButton icon={MinusSignIcon} label="Minimize" side="top" onClick={(e) => away(!e.detail)} />
      </header>
      <Messages assistant={assistant} canEdit={canEdit} blank={blank} />
      <Composer assistant={assistant} canEdit={canEdit} />
    </section>
  );
});

/** The messages, at the newest words for as long as the person doesn't scroll away from them. With none yet, what to ask first. */
function Messages({ assistant, canEdit, blank }: { assistant: Assistant; canEdit: boolean; blank: boolean }) {
  const turns = useAssistant(assistant, (a) => a.turns);
  const box = useRef<HTMLDivElement>(null);
  const awayRef = useRef(false);
  useEffect(() => void markdown(), []);
  useLayoutEffect(() => {
    if (!awayRef.current) box.current!.scrollTop = box.current!.scrollHeight;
  }, [turns]);
  const starts = STARTS[!canEdit ? "read" : blank ? "blank" : "written"];
  return (
    <div
      ref={box}
      className="chat-scroll"
      onScroll={(e) => {
        const node = e.currentTarget;
        awayRef.current = node.scrollHeight - node.clientHeight - node.scrollTop > 24;
      }}
    >
      {turns.length ? (
        <div className="chat-messages" role="log" aria-label="Messages" aria-busy={turns.some(isBusy)}>
          {turns.map((t) => (
            <Said key={t.id} assistant={assistant} turn={t} last={t === turns.at(-1)} />
          ))}
        </div>
      ) : (
        <div className="chat-welcome">
          <p>{canEdit ? "Ask about this page, or say what to write or change." : "Ask about this page."}</p>
          <div className="chat-starts" role="group" aria-label="Things to ask">
            {starts.map((words) => (
              <button key={words} type="button" className="chat-start" onMouseDown={keep} onClick={() => assistant.set({ words })}>
                {words}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** A message and its answer. `last`: nothing was said after it, so what it offers to do next can be done. */
const Said = memo(function Said({ assistant, turn, last }: { assistant: Assistant; turn: Turn; last: boolean }) {
  const { id, words, parts, state, error } = turn;
  const busy = isBusy(turn);
  // What it did to the page, one after another, is one list.
  const pieces: (Part | Part[])[] = [];
  for (const part of parts) {
    const before = pieces.at(-1);
    if ("did" in part && Array.isArray(before)) before.push(part);
    else pieces.push("did" in part ? [part] : part);
  }
  return (
    <div className="chat-turn">
      <p className="chat-said">{words}</p>
      <div className="chat-answer">
        {pieces.map((piece, i) =>
          Array.isArray(piece) ? (
            <Trace key={i}>
              {piece.map((p, n) => "did" in p && <TraceStep key={n} icon={p.failed ? undefined : Tick02Icon} title={p.did} status={p.failed ? "failed" : undefined} />)}
            </Trace>
          ) : (
            "text" in piece && <Words key={i} text={piece.text} />
          ),
        )}
        {busy && <Now parts={parts} />}
        {state === "stopped" && <p className="chat-quiet">Stopped</p>}
        {state === "cut" && (
          <div className="chat-more">
            <p className="chat-quiet">It ran out of room before it was done.</p>
            {last && (
              <button type="button" className="outline-btn" onClick={() => assistant.send("Go on")}>
                Go on
              </button>
            )}
          </div>
        )}
        {error && (
          <Notice
            tone="problem"
            title={error.message}
            action={
              ["not-configured", "denied", "over-limit"].includes(error.code)
                ? { label: "Open Settings", run: () => void alto.openSettings().catch(() => {}) }
                : last && error.code !== "no-shell"
                  ? { label: "Try again", run: () => assistant.again(id) }
                  : undefined
            }
          />
        )}
      </div>
    </div>
  );
});

/** What draws Markdown is a good part of the page's code, so it comes once the chat is open. Until then, and without it, words are drawn as they were written. */
const markdown = () => import("alto-ui/markdown").then((m) => ({ default: m.Markdown }), () => ({ default: Plain }));
const Markdown = lazy(markdown);
const Plain = ({ text }: { text: string }) => (
  <div className="prose">
    {text.trim().split(/\n{2,}/).map((words, i) => (
      <p key={i}>{words}</p>
    ))}
  </div>
);
const Words = memo(function Words({ text }: { text: string }) {
  return (
    <Suspense fallback={<Plain text={text} />}>
      <Markdown text={text} />
    </Suspense>
  );
});

/** Says that the assistant is at it while nothing else does: before its first words, and when they stop coming. */
function Now({ parts }: { parts: Part[] }) {
  // The answer, once nothing has come to it for a second.
  const [quiet, setQuiet] = useState<Part[]>();
  useEffect(() => {
    const timer = setTimeout(() => setQuiet(parts), 1000);
    return () => clearTimeout(timer);
  }, [parts]);
  const last = parts.at(-1);
  if (last && "text" in last && quiet !== parts) return null;
  return <ShimmerText className="chat-quiet">{last ? "Working" : "Thinking"}</ShimmerText>;
}

/** The field, as tall as its words up to a few lines, and the button that sends, or stops what is being answered. */
function Composer({ assistant, canEdit }: { assistant: Assistant; canEdit: boolean }) {
  const words = useAssistant(assistant, (a) => a.words);
  const busy = useAssistant(assistant, (a) => a.turns.some(isBusy));
  const field = useRef<HTMLTextAreaElement>(null);
  // With a finger, a field that has the focus brings up the keyboard, over what there is to read.
  useLayoutEffect(() => {
    if (matchMedia("(pointer: fine)").matches) field.current!.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "0";
    el.style.height = `${Math.min(FIELD, el.scrollHeight)}px`;
  }, [words]);
  const empty = !words.trim();
  return (
    <div className="chat-write">
      <textarea
        ref={field}
        rows={1}
        aria-label="Message to the assistant"
        placeholder={canEdit ? "Ask, or say what to write" : "Ask about this page"}
        enterKeyHint="send"
        value={words}
        onChange={(e) => assistant.set({ words: e.target.value })}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || composing(e) || commitFirst(e)) return;
          e.preventDefault();
          assistant.send();
        }}
      />
      <Tip label={busy ? "Stop" : "Send"} side="top">
        <button type="button" className={busy ? "send is-stop" : "send"} aria-label={busy ? "Stop" : "Send"} aria-disabled={(!busy && empty) || undefined} onMouseDown={keep} onClick={() => (busy ? assistant.stop() : assistant.send())}>
          <Icon name={busy ? StopIcon : ArrowUp02Icon} />
        </button>
      </Tip>
    </div>
  );
}
