// A text field in which a thing that is named is a tag: its icon and its name in color, one with the words around it, as an
// app in a PromptBox. What it holds is still plain text, with the names in it.
import { useImperativeHandle, useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type Ref } from "react";
import { cx } from "./cx";
import { AppName } from "./app-name";
import "./tag-field.css";

/** A thing that is named in a text. `at`: where its tags start there. None: it is from before they were kept, and is where the text names it. */
export type Placed = { name: string; at?: number[] };
/** `icon`: a drawing of it, or its own picture in an `img`. `color`: its own, where it has one. */
export type Tag = Placed & { icon: ReactNode; color?: string };
/** The field, which answers as a `textarea` does. A tag is as many letters as its name. `placed`: `tags` with where each is in it. */
export type TagBox = HTMLDivElement & Pick<HTMLTextAreaElement, "value" | "selectionStart" | "selectionEnd" | "setSelectionRange"> & { placed<T extends Placed>(tags: T[]): T[] };
/** What changed in a text: `by` letters stand where `from` to `to` were. */
export type Edit = { from: number; to: number; by: number };

/** Where `text` names those of `tags` that don't say where they are: each word or few apart. The longest name goes first. */
function guessed<T extends Placed>(text: string, tags: T[]): [number, T][] {
  const names = [...new Map(tags.filter((t) => t.name && !t.at).map((t) => [t.name, t])).values()].sort((a, b) => b.name.length - a.name.length);
  if (!names.length) return [];
  const any = names.map((t) => t.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return [...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(${any})(?![\\p{L}\\p{N}])`, "gu"))].map((m) => [m.index, names.find((t) => t.name === m[0])!]);
}
/** `text` in parts, each tag of `tags` in it apart, with which it is. */
export function byTags<T extends Placed>(text: string, tags: T[]): (string | T)[] {
  const parts: (string | T)[] = [];
  let end = 0;
  for (const [at, tag] of [...tags.flatMap((t) => (t.at ?? []).map((at): [number, T] => [at, t])), ...guessed(text, tags)].sort(([a], [b]) => a - b)) {
    if (at < end || !tag.name || !text.startsWith(tag.name, at)) continue;
    parts.push(text.slice(end, at), tag);
    end = at + tag.name.length;
  }
  return [...parts, text.slice(end)].filter((part) => part !== "");
}
/** `tags` with where each is in `text`, those too that didn't say. */
export function placed<T extends Placed>(text: string, tags: T[]): T[] {
  const at = new Map<T, number[]>(tags.map((t) => [t, []]));
  let end = 0;
  for (const part of byTags(text, tags)) {
    if (typeof part !== "string") at.get(part)!.push(end);
    end += typeof part === "string" ? part.length : part.name.length;
  }
  return tags.map((t) => ({ ...t, at: at.get(t)! }));
}
/** `tags` after an edit of their text: one the edit cut into is none any more. */
export const moved = <T extends Placed>(tags: T[], { from, to, by }: Edit): T[] =>
  tags.map((t) => ({ ...t, at: (t.at ?? []).flatMap((at) => (at + t.name.length <= from ? [at] : at >= to ? [at + by - (to - from)] : [])) }));
/** What changed from `was` to `now`, where only the texts are known. */
export function editOf(was: string, now: string): Edit {
  const short = Math.min(was.length, now.length);
  let from = 0;
  while (from < short && was[from] === now[from]) from++;
  let same = 0;
  while (same < short - from && was[was.length - 1 - same] === now[now.length - 1 - same]) same++;
  return { from, to: was.length - same, by: now.length - same - from };
}

const nameOf = (node: Node) => (node instanceof HTMLElement ? node.dataset.tag : undefined);
/** The text of what is in `node`. A browser ends a field that is empty, or whose last line is, with a break that isn't text. */
function textIn(node: Node, whole: boolean): string {
  return [...node.childNodes].map((n) => (n.nodeName === "BR" ? (whole && n === node.lastChild ? "" : "\n") : (nameOf(n) ?? (n.nodeType === Node.TEXT_NODE ? n.nodeValue! : textIn(n, false))))).join("");
}

/**
 * `value`: its text; `tags`: what is a tag in it, each where it says (`at`). It is as tall as its text, up to what CSS allows. `label`
 * is for a screen reader, `placeholder` what stands in it while it is empty. `onChange` and `onSelect` get the field (and
 * `onChange` the letters that were typed, where it was those), and it is what `box` has too: its `value` and its caret are a textarea's.
 */
export function TagField({ box, label, placeholder, value, tags, onChange, onSelect, className, ...rest }: { box?: Ref<TagBox>; label: string; placeholder?: string; value: string; tags: Tag[]; onChange: (field: TagBox, typed: string | null) => void; onSelect?: (field: TagBox) => void } & Omit<HTMLAttributes<HTMLDivElement>, "onChange" | "onSelect" | "children">) {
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
      placed: {
        configurable: true,
        value: <T extends Placed>(tags: T[]) =>
          tags.map((t) => ({
            ...t,
            at: [...el.querySelectorAll<HTMLElement>("[data-tag]")].filter((n) => nameOf(n) === t.name).map((n) => {
              const before = document.createRange();
              before.setStart(el, 0);
              before.setEndBefore(n);
              return textIn(before.cloneContents(), false).length;
            }),
          })),
      },
      setSelectionRange: { configurable: true, value: (from: number, to: number) => getSelection()!.setBaseAndExtent(...place(from), ...place(to)) },
    });
  }, []);
  useImperativeHandle(box, () => field.current!, []);
  // What is typed is the browser's to draw: only a text that came another way is put there.
  useLayoutEffect(() => {
    const el = field.current!;
    if (el.value === value) return;
    const parts = byTags(value, tags.map(({ name, at }, i) => ({ name, at, i })));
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
      <div ref={field} {...rest} className={cx("tag-field", className)} role="textbox" aria-multiline aria-label={label} aria-placeholder={placeholder} data-label={value ? undefined : placeholder} contentEditable="plaintext-only" translate="no" suppressContentEditableWarning onInput={(e) => onChange(field.current!, (e.nativeEvent as InputEvent).data)} />
      <div ref={drawn} hidden>
        {tags.map((tag, i) => (
          <AppName key={i} media={tag.icon} color={tag.color}>{tag.name}</AppName>
        ))}
      </div>
    </>
  );
}
