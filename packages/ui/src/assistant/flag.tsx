// What the assistant changed on the page and the person hasn't seen to yet: the app marks it where it stands (`--flag`),
// and under it is a pill to undo, ask for another change, or accept it. Nothing waits for that: the change is
// made already, and one the person approved before it was made isn't marked.
import { CursorRectangleSelection01Icon, Tick02Icon, UndoIcon } from "@hugeicons/core-free-icons";
import type { MayRestart } from "./dictate";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Icon, keep } from "../kit";
import { AskField } from "./ask-field";
import "./flag.css";

/** Its height, what it keeps clear of on every side, and the bar over the page. */
const HIGH = 36;
const ROOM = 8;
const BAR = 48;

/**
 * `els`: what stands changed, on the page as it is now. `over`: what else floats at the page's foot, as a selector: the pill
 * stays above it, as above the chat. `onAsk`: what to change instead, in the person's words; without it that isn't offered. `onProblem`: why dictation is over.
 * `last`: earlier answers stay marked after Undo, which takes back the newest (alto-ui/last-answer).
 * `mayRestart`: the app's word on what is only on its page, before it starts again for the microphone.
 * `onRestart`: the page starts again to have the microphone, and this is gone after it: the app keeps those words.
 */
export function Flag({ els, over, last, onUndo, onAsk, onAccept, onProblem, mayRestart, onRestart }: { els: () => (Element | null | undefined)[]; over?: string; last: boolean; onUndo: () => void; onAsk?: (words: string) => void; onAccept: () => void; onProblem: (why: string) => void; mayRestart: MayRestart; onRestart: (words: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [at, setAt] = useState<{ x: number; top: number }>();
  /** Under the lowest of what is in sight, or at the window's foot where that goes on past it. */
  const place = () => {
    const seen = els().flatMap((el) => el?.getBoundingClientRect() ?? []).filter((b) => b.height && b.bottom > BAR && b.top < innerHeight - ROOM);
    const low = seen.sort((a, b) => b.bottom - a.bottom)[0];
    if (!low) return setAt(undefined);
    const x = Math.round(low.left + low.width / 2);
    let foot = innerHeight;
    for (const el of document.querySelectorAll([".chat", ".chat-bubble", ".alto-eyes", over].filter(Boolean).join())) {
      const b = el.getBoundingClientRect();
      // Half its own width, and a little: what stands beside it isn't in its way.
      if (b.height && b.left < x + 170 && b.right > x - 170) foot = Math.min(foot, b.top);
    }
    const top = Math.round(Math.max(BAR + ROOM, Math.min(low.bottom + ROOM, foot - HIGH - ROOM)));
    setAt((was) => (was?.x === x && was.top === top ? was : { x, top }));
  };
  const latest = useRef(place);
  latest.current = place;
  useLayoutEffect(place);
  useEffect(() => {
    const again = () => latest.current();
    const sizes = new ResizeObserver(again);
    for (const el of [...els(), ...document.querySelectorAll(".chat")]) if (el) sizes.observe(el);
    addEventListener("scroll", again, true);
    addEventListener("resize", again);
    return () => (sizes.disconnect(), removeEventListener("scroll", again, true), removeEventListener("resize", again));
  });
  if (!at) return null;
  const style = { "--x": `${at.x}px`, top: at.top } as CSSProperties;
  if (asking && onAsk) return <AskField label="What should change?" busy={false} style={style} onAsk={(words) => (setAsking(false), onAsk(words))} onClose={() => setAsking(false)} onProblem={onProblem} mayRestart={mayRestart} onRestart={onRestart} />;
  return (
    <div className="pill floats flag" role="group" aria-label="What the assistant changed" style={style}>
      <button type="button" className="tb" onMouseDown={keep} onClick={onUndo}>
        <Icon name={UndoIcon} />
        {last ? "Undo last" : "Undo"}
      </button>
      {onAsk && (
        <button type="button" className="tb" onMouseDown={keep} onClick={() => setAsking(true)}>
          <Icon name={CursorRectangleSelection01Icon} />
          Ask for change
        </button>
      )}
      <button type="button" className="tb is-accept" onMouseDown={keep} onClick={onAccept}>
        <Icon name={Tick02Icon} />
        Accept
      </button>
    </div>
  );
}
