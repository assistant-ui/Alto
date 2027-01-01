// A text field in which a thing that is named is a tag: its icon and its name in color, one with the words around it, as an
// app in a PromptBox. What it holds is still plain text, with the names in it.
import { useImperativeHandle, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { cx } from "./cx";
import { AppName } from "./app-name";
import "./tag-field.css";

/** `icon`: a drawing of it, or its own picture in an `img`. `color`: its own, where it has one. */
export type Tag = { name: string; icon: ReactNode; color?: string };
/** The field, which answers as a `textarea` does. A tag is as many letters as its name. */
export type TagBox = HTMLDivElement & Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd" | "setSelectionRange">;

/** Letters of languages written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Burmese): a name ends at one, and starts after one. Korean has a space before a name, but none after it ("회의록을"). */
const UNSPACED = ["Han", "Hira", "Kana", "Thai", "Laoo", "Khmr", "Mymr"].map((script) => `\\p{scx=${script}}`).join("");

/** `text` in parts, each word or few that names one of `tags` apart, with which it is. The longest name goes first. */
export function byTags<T extends { name: string }>(text: string, tags: T[]): (string | T)[] {
  const names = [...new Map(tags.filter((t) => t.name).map((t) => [t.name, t])).values()].sort((a, b) => b.name.length - a.name.length);
  if (!names.length) return [text];
  const any = names.map((t) => t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return text.split(new RegExp(`(?<=^|[^\\p{L}\\p{N}]|[${UNSPACED}])(${any})(?=$|[^\\p{L}\\p{N}]|[${UNSPACED}\\p{sc=Hang}])`, "u")).map((part, i) => (i % 2 ? names.find((t) => t.name === part)! : part)).filter((part) => part !== "");
}

const nameOf = (node: Node) => (node instanceof HTMLElement ? node.dataset.tag : undefined);
/** The text of what is in `node`. A browser ends a field that is empty, or whose last line is, with a break that isn't text. */
function textIn(node: Node, whole: boolean): string {
  return [...node.childNodes].map((n) => (n.nodeName === "BR" ? (whole && n === node.lastChild ? "" : "\n") : (nameOf(n) ?? (n.nodeType === Node.TEXT_NODE ? n.nodeValue! : textIn(n, false))))).join("");
}

/**
 * `value`: its text; `tags`: what is a tag where the text names it. It is as tall as its text, up to what CSS allows. `label`
 * is for a screen reader, `placeholder` what stands in it while it is empty. `onChange` and `onSelect` get the field, and it
 * is what `box` has too: its `value` and its caret are a textarea's.
 */
export function TagField({ box, label, placeholder, value, tags, onChange, onSelect, className, ...rest }: { box?: Ref<TagBox>; label: string; placeholder?: string; value: string; tags: Tag[]; onChange: (field: TagBox) => void; onSelect?: (field: TagBox) => void } & Omit<HTMLAttributes<HTMLDivElement>, "onChange" | "onSelect" | "children">) {
  const field = useRef<TagBox>(null);
  const drawn = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = field.current!;
    const caret = (end: "end" | "start") => {
      const at = getSelection();
      if (!at?.rangeCount || !el.contains(at.anchorNode)) return el.value.length;
      const range = at.getRangeAt(0);
      const before = document.createRange();
      before.setStart(el, 0);
      before.setEnd(range[`${end}Container`], range[`${end}Offset`]);
      return textIn(before.cloneContents(), false).length;
    };
    /** Where a place in the text is in the field: after a tag, for one within it. */
    const place = (to: number): [Node, number] => {
      let left = to;
      for (const [i, n] of el.childNodes.entries()) {
        const long = (nameOf(n) ?? n.nodeValue ?? "").length;
        if (n.nodeType === Node.TEXT_NODE && left <= long) return [n, left];
        if (left <= 0) return [el, i];
        left -= n.nodeName === "BR" ? 1 : long;
      }
      return [el, el.childNodes.length];
    };
    Object.defineProperties(el, {
      value: { configurable: true, get: () => textIn(el, true) },
      selectionStart: { configurable: true, get: () => caret("start") },
      selectionEnd: { configurable: true, get: () => caret("end") },
      setSelectionRange: { configurable: true, value: (from: number, to: number) => getSelection()!.setBaseAndExtent(...place(from), ...place(to)) },
    });
  }, []);
  useImperativeHandle(box, () => field.current!, []);
  // What is typed is the browser's to draw: only a text that came another way is put there.
  useLayoutEffect(() => {
    const el = field.current!;
    if (el.value === value) return;
    const parts = byTags(value, tags.map(({ name }, i) => ({ name, i })));
    el.replaceChildren(...parts.map((part) => (typeof part === "string" ? document.createTextNode(part) : drawn.current!.children[part.i]!.cloneNode(true))));
    if (document.activeElement === el) el.setSelectionRange(value.length, value.length);
  });
  // The caret moves by keys and presses that a field like this has no event for.
  const heard = useRef(onSelect);
  heard.current = onSelect;
  useLayoutEffect(() => {
    const moved = () => document.activeElement === field.current && heard.current?.(field.current!);
    document.addEventListener("selectionchange", moved);
    return () => document.removeEventListener("selectionchange", moved);
  }, []);
  return (
    <>
      <div ref={field} {...rest} className={cx("tag-field", className)} role="textbox" aria-multiline aria-label={label} aria-placeholder={placeholder} data-label={value ? undefined : placeholder} contentEditable="plaintext-only" translate="no" suppressContentEditableWarning onInput={() => onChange(field.current!)} />
      <div ref={drawn} hidden>
        {tags.map((tag, i) => (
          <AppName key={i} media={tag.icon} color={tag.color}>{tag.name}</AppName>
        ))}
      </div>
    </>
  );
}
