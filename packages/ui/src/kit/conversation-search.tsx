import { ArrowDown01Icon, ArrowUp01Icon, Search01Icon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { composing, escapes } from "../keys";
import { Icon } from "./icons";
import { IconButton } from "./controls/icon-button";
import "./conversation-search.css";

/** One place the words are: what is before and after them, and how far down the conversation it is, from 0 to 1. */
export type SearchHit = { id: string; before: string; match: string; after: string; at: number };

/** Finds words in a conversation. It says which of the `hits` is shown and how many there are, shows its line, and marks on a rail where each is. Enter and the arrows go to the next one, with Shift to the last. Put away with the keyboard in it, it gives that back to what had it before; `refocus`: to what instead, where that is gone, as a button is that opens out to this. */
export function ConversationSearch({ label = "Find in conversation", value, hits, current, onChange, onCurrent, onClose, refocus }: { label?: string; value: string; hits: SearchHit[]; current: number; onChange: (value: string) => void; onCurrent: (index: number) => void; onClose?: () => void; refocus?: () => HTMLElement | null }) {
  const self = useRef<HTMLDivElement>(null);
  // As it is first drawn: what opened it may go in the same draw.
  const [had] = useState(() => {
    // On a server nothing has it, and this shows nowhere.
    if (typeof document === "undefined") return { el: null };
    const el = document.activeElement as HTMLElement | null;
    const picked = getSelection();
    // A field keeps its caret by itself; in text that is written on the page it is the page's selection.
    return { el, caret: el?.isContentEditable && picked?.rangeCount ? picked.getRangeAt(0).cloneRange() : undefined };
  });
  useLayoutEffect(() => {
    const here = self.current!;
    return () => {
      if (!here.contains(document.activeElement)) return;
      // Once the page is drawn without it, unless the app has put the keyboard somewhere.
      queueMicrotask(() => {
        if (document.activeElement !== document.body) return;
        const back = had.el?.isConnected && had.el !== document.body;
        (back ? had.el : refocus?.())?.focus({ preventScroll: true });
        if (back && had.caret) getSelection()?.setBaseAndExtent(had.caret.startContainer, had.caret.startOffset, had.caret.endContainer, had.caret.endOffset);
      });
    };
  }, []);
  const hit = hits[current];
  const step = (by: number) => hits.length > 0 && onCurrent((current + by + hits.length) % hits.length);
  return (
    <div ref={self} className="talk-find" role="search">
      <div>
        <div className="field">
          <Icon name={Search01Icon} size={16} />
          <input
            aria-label={label}
            placeholder={label}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              } else if (escapes(e) && onClose) {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <span className="talk-find-count" role="status">
            {value && (hits.length ? `${current + 1} of ${hits.length}` : "Not found")}
          </span>
          <IconButton icon={ArrowUp01Icon} label="Last one" size={16} disabled={!hits.length} onClick={() => step(-1)} />
          <IconButton icon={ArrowDown01Icon} label="Next one" size={16} disabled={!hits.length} onClick={() => step(1)} />
          {onClose && <IconButton icon="close" label="Close" size={14} onClick={onClose} />}
        </div>
        {hit && (
          <p key={hit.id}>
            {hit.before}
            <mark>{hit.match}</mark>
            {hit.after}
          </p>
        )}
      </div>
      {hits.length > 0 && (
        <div className="talk-find-rail" aria-hidden>
          {hits.map((one) => (
            <i key={one.id} className={one === hit ? "is-on" : undefined} style={{ "--at": one.at } as CSSProperties} />
          ))}
        </div>
      )}
    </div>
  );
}
