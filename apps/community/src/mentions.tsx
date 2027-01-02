// Mentions on the page: the list that comes up as a person types "@" (useMentionPicker), and the names a message
// mentions, marked in its words (markMentions). Which names those are, the host reads (shared/mentions.ts).
import { findByName, nameMatch } from "alto-ui/find";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { UNSPACED } from "alto-ui/name-start";
import { Avatar, Icon } from "alto-ui/kit";
import { UserGroupIcon } from "@hugeicons/core-free-icons";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { keptForm, nameKey } from "../../../packages/protocol/src/file-names";
import type { Mention } from "../shared/community";
import { AgentFace } from "./agents";
import { EVERYONE, MENTION_START, NAME_END } from "../shared/mentions";

/** Someone a message can mention: a person, or an agent. */
export type Mentionable = { id: string; name: string; image?: string; agent?: boolean };

/** Spaces as a mark nameMatch doesn't trim, so "@Ann " still asks for a name that goes on after "Ann", and the list closes when none does. */
const unspaced = (s: string) => s.replace(/\s+/g, "_");
/** What is typed of a name right before the caret, from its "@" on. */
const TYPED = new RegExp(`(?:^|[\\s(${UNSPACED}]\\p{M}*)@([^\\n@]{0,40})$`, "u");
const SHOWN = 6;

/** The picker of the text box `box`: its list, to be drawn beside it, what the box takes (`props`), and its keys, which answer whether they took one. */
export function useMentionPicker(box: RefObject<HTMLTextAreaElement | null>, text: string, setText: (text: string) => void, people: Mentionable[]) {
  const id = useId();
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  /** The "@" whose list was closed, or whose name was picked. */
  const [closed, setClosed] = useState<number>();
  const typed = TYPED.exec(text.slice(0, caret))?.[1];
  const from = caret - (typed?.length ?? 0) - 1;
  const matches =
    typed === undefined || closed === from
      ? []
      : // A word of the name starts with what was typed, case and accents not counting (0 or 1 of nameMatch).
        findByName(people, unspaced(typed), (p) => unspaced(p.name)).filter((p) => nameMatch(unspaced(p.name), unspaced(typed))! < 2);
  // A name typed whole needs no picking.
  const list = matches.length === 1 && nameKey(matches[0]!.name) === nameKey(typed!) ? [] : matches.slice(0, SHOWN);
  const on = Math.min(at, list.length - 1);
  // Its "@" gone, or the message sent, the next one there has its list again.
  useEffect(() => {
    if (closed !== undefined && text[closed] !== "@") setClosed(undefined);
  }, [text, closed]);
  const look = () => {
    const now = box.current?.selectionStart ?? 0;
    if (now !== caret) (setCaret(now), setAt(0));
  };
  /** Where the caret goes with the picked name's words, before another key is typed. */
  const moved = useRef<number>(undefined);
  useLayoutEffect(() => {
    if (moved.current === undefined) return;
    box.current?.focus();
    box.current?.setSelectionRange(moved.current, moved.current);
    moved.current = undefined;
  }, [text]);
  function pick(p: Mentionable) {
    const before = `${text.slice(0, from)}@${p.name} `;
    setText(before + text.slice(caret).replace(/^ /, ""));
    setClosed(from);
    setCaret(before.length);
    moved.current = before.length;
  }
  function onKey(e: KeyboardEvent): boolean {
    if (!list.length || composing(e)) return false;
    const picks = (e.key === "Enter" || e.key === "Tab") && !e.shiftKey;
    if (picks && commitFirst(e)) return true;
    if (e.key === "ArrowDown") setAt((on + 1) % list.length);
    else if (e.key === "ArrowUp") setAt((on - 1 + list.length) % list.length);
    else if (escapes(e)) setClosed(from);
    else if (picks) pick(list[on]!);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
  return {
    onKey,
    props: { onSelect: look, "aria-autocomplete": "list" as const, "aria-controls": list.length ? id : undefined, "aria-activedescendant": list.length ? `${id}-${on}` : undefined },
    list: list.length > 0 && (
      <ul id={id} className="menu mention-list" role="listbox" aria-label="People to mention">
        {list.map((p, i) => (
          <li key={p.id} id={`${id}-${i}`} className="mi" role="option" aria-selected={i === on} data-highlighted={i === on || undefined} onPointerMove={() => i !== on && setAt(i)} onMouseDown={(e) => (e.preventDefault(), pick(p))}>
            {p.id === EVERYONE ? <Icon name={UserGroupIcon} /> : p.agent ? <AgentFace name={p.name} size={16} /> : <Avatar name={p.name} image={p.image} size={16} />}
            <span className="mi-text">{p.name}</span>
          </li>
        ))}
      </ul>
    ),
  };
}

type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] };

/** Where each mentioned name stands in `text`, from its "@" to its end, however its accents are typed (shared/mentions.ts). */
function marksIn(text: string, any: RegExp): [number, number][] {
  const whole = keptForm(text);
  const found = [...whole.matchAll(any)].map((m): [number, number] => [m.index, m.index + m[0].length]);
  if (whole === text || !found.length) return found;
  // Found in the one spelling, drawn as written: how far each of its characters reaches there.
  const at = [0];
  let to = 0;
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    const from = at.length - 1;
    const long = keptForm(segment).length;
    to += segment.length;
    for (let i = 1; i <= long; i++) at[from + i] = to;
  }
  return found.map(([from, end]) => [at[from]!, at[end]!]);
}

/** Markdown's step (rehype) that puts each mentioned name of a message in a span of its own, outside code. */
export function markMentions(mentions: Mention[]) {
  const names = [...new Set(mentions.map((m) => `@${keptForm(m.as)}`))].sort((a, b) => b.length - a.length);
  const any = new RegExp(`${MENTION_START}(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})${NAME_END}`, "gu");
  const walk = (node: Node) => {
    if (node.tagName === "code") return;
    node.children = node.children?.flatMap((child): Node[] => {
      if (child.type !== "text") return (walk(child), [child]);
      const text = child.value!;
      const parts: Node[] = [];
      let at = 0;
      for (const [from, end] of marksIn(text, any)) {
        if (from > at) parts.push({ type: "text", value: text.slice(at, from) });
        parts.push({ type: "element", tagName: "span", properties: { className: ["mention"] }, children: [{ type: "text", value: text.slice(from, end) }] });
        at = end;
      }
      if (at < text.length) parts.push({ type: "text", value: text.slice(at) });
      return parts;
    });
  };
  return () => walk;
}
