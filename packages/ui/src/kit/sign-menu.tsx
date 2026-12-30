// The menu a sign opens in a field that keeps the focus: Pages' "/" and "@", and the "@" of an assistant's
// field, there and in Chat. What it offers is the app's own; here are its rows, its tabs, its keys, and in a plain text
// field, where the "@" is and what is typed after it (useAt).
import type { Linkable } from "@alto-os/sdk";
import { DashboardSquare01Icon, Message01Icon } from "@hugeicons/core-free-icons";
import { Fragment, isValidElement, useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { fileIcon } from "../files/file-icon";
import { commitFirst, composing, escapes } from "../input/keys";
import { Icon, type AnyIcon } from "./icons";
import { ScrollFade } from "./scroll-fade";

/** One thing to pick. `about`: a few words at its end. `typed`: what to type in its place. `group`: the section it is in; one with none stands first, under no name. */
export type SignRow = { kind: string; label: string; icon?: ReactNode | AnyIcon; about?: string; typed?: string; group: string; href?: string };

/** The icon of something to link to (alto.files.links()): its file's, or what it is. */
export const linkIcon = (x: Pick<Linkable, "kind" | "app" | "name">): AnyIcon => (x.kind === "file" ? fileIcon(x.app, x.name) : x.kind === "chat" ? Message01Icon : DashboardSquare01Icon);

/** What may be typed after an "@" and still be a name that is looked for. */
export const isName = (typed: string) => !/^\s|\n|\s\s/.test(typed) && typed.length <= 60;

/** A key pressed while a menu is open over a field that keeps the focus. Whether it was the menu's. `onTab`: Tab goes through its tabs. */
export function menuKey<T>(e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "target" | "preventDefault" | "stopPropagation">, { rows, at, onAt, onPick, onTab, onClose }: { rows: T[]; at: number; onAt: (row: number) => void; onPick: (row: T) => void; onTab?: (by: number) => void; onClose: () => void }): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey || composing(e)) return false;
  if (onTab && e.key === "Tab") return onTab(e.shiftKey ? -1 : 1), true;
  if (escapes(e)) return onClose(), true;
  if (!rows.length) return false;
  if (e.key === "ArrowDown") onAt((at + 1) % rows.length);
  else if (e.key === "ArrowUp") onAt((at + rows.length - 1) % rows.length);
  else if (e.key === "Enter" || e.key === "Tab") commitFirst(e) || onPick(rows[at]!);
  else return false;
  return true;
}

/** A menu's rows, each section under its name (`named`), with a hairline between two (`lined`). `at`: the one the keys are on. */
export function SignRows<T extends SignRow>({ rows, at, onAt, onPick, named, lined }: { rows: T[]; at: number; onAt: (row: number) => void; onPick: (row: T) => void; named?: boolean; lined?: boolean }) {
  return rows.map((k, i) => (
    <Fragment key={`${k.kind} ${k.href ?? k.label}`}>
      {named && k.group && k.group !== rows[i - 1]?.group && (
        <>
          {i > 0 && lined && <div className="slash-line" role="presentation" />}
          <div className="slash-group" role="presentation">
            {k.group}
          </div>
        </>
      )}
      <div className="slash-item" role="option" aria-selected={i === at} ref={i === at ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined} onPointerMove={() => i !== at && onAt(i)} onClick={() => onPick(k)}>
        {isValidElement(k.icon) ? <span className="slash-face">{k.icon}</span> : k.icon ? <Icon name={k.icon as AnyIcon} size={16} /> : null}
        <span>{k.label}</span>
        {k.about && <small>{k.about}</small>}
        {k.typed && <kbd>{k.typed}</kbd>}
      </div>
    </Fragment>
  ));
}

/** The menu with tabs, which stay while what is under them scrolls. `named`: its sections have their names. `note`: what stands under the rows, or for them. */
export function SignMenu<T extends SignRow, Tab extends string>({ label, tabs, tab, onTab, note, rows, at, onAt, onPick, named, style }: { label: string; tabs: readonly Tab[]; tab: Tab; onTab: (tab: Tab) => void; note?: string; rows: T[]; at: number; onAt: (row: number) => void; onPick: (row: T) => void; named?: boolean; style: CSSProperties }) {
  return (
    <div className="menu floats slash is-tagging" style={style} onMouseDown={(e) => e.preventDefault()}>
      <div className="slash-tabs" role="tablist" aria-label={label}>
        {tabs.map((name) => (
          <button key={name} type="button" role="tab" tabIndex={-1} aria-selected={name === tab} onClick={() => onTab(name)}>
            {name}
          </button>
        ))}
      </div>
      <ScrollFade key={tab} role="listbox" aria-label={label}>
        <SignRows rows={rows} at={at} onAt={onAt} onPick={onPick} named={named} />
        {note && <p className="slash-note">{note}</p>}
      </ScrollFade>
    </div>
  );
}

/**
 * What floats over the page while `show`: it comes in (.floats) and, a little quicker, goes the way it
 * came, showing as it goes what it showed last. `children` is asked only while it shows.
 */
export function Float({ show, children }: { show: boolean; children: () => ReactNode }) {
  const last = useRef<ReactNode>(null);
  const [here, setHere] = useState(show);
  if (show) last.current = children();
  if (show && !here) setHere(true);
  useEffect(() => {
    if (show) return;
    const gone = setTimeout(() => setHere(false), 80);
    return () => clearTimeout(gone);
  }, [show]);
  return here ? (
    <div className="float" data-leaving={!show || undefined} inert={!show}>
      {last.current}
    </div>
  ) : null;
}

/** A `textarea`, or a `TagField`. */
type Field = HTMLElement & Pick<HTMLTextAreaElement, "value" | "selectionStart" | "setSelectionRange">;

/**
 * The "@" of a text field whose `words` the app keeps: one typed after a space or at the start opens the menu, and so does
 * a button with `data-plus`, which puts one there (`toggle`) and takes it out again where nothing comes of it. `query`: what is
 * typed after it, undefined while the menu is closed.
 */
export function useAt(field: RefObject<Field | null>, words: string, onWords: (words: string) => void) {
  const [caret, setCaret] = useState(0);
  const [sign, setSign] = useState<{ from: number; put?: true }>();
  const after = sign && words[sign.from] === "@" && caret > sign.from ? words.slice(sign.from + 1, caret) : undefined;
  const query = after !== undefined && isName(after) ? after : undefined;
  /** Puts the caret there as the field gets its new words, which would leave it at their end: before anything more is typed. */
  const moved = useRef<number>(undefined);
  const move = (to: number) => (setCaret(to), (moved.current = to));
  useLayoutEffect(() => {
    const to = moved.current;
    if (to === undefined || field.current!.value !== words) return;
    // Without the focus it goes there as the field gets it.
    if (document.activeElement !== field.current) return;
    moved.current = undefined;
    field.current!.setSelectionRange(to, to);
  });
  /** `text` in the place of the "@" and what was typed after it. */
  const put = (text: string) => {
    if (!sign) return;
    onWords(words.slice(0, sign.from) + text + words.slice(caret));
    setSign(undefined);
    move(sign.from + text.length);
  };
  const close = () => (sign?.put && after === "" ? put("") : setSign(undefined));
  const closing = useRef(close);
  closing.current = close;
  useEffect(() => {
    if (sign && query === undefined) close();
  });
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The field an input method is composing in: what it has so far ("ㅎ", "かい") is no name yet. */
  const unfinished = useRef<EventTarget>(null);
  useEffect(() => {
    if (!sign) return;
    const away = (e: PointerEvent) => e.target !== field.current && !(e.target as Element).closest(".slash, [data-plus]") && closing.current();
    addEventListener("pointerdown", away, true);
    addEventListener("resize", redraw);
    const composes = (e: Event) => {
      if (e.target !== field.current) return;
      unfinished.current = e.type === "compositionstart" || e.type === "compositionupdate" ? e.target : null;
      // Firefox puts the finished words in after compositionend.
      if (!unfinished.current) setTimeout(redraw);
    };
    const heard = ["compositionstart", "compositionupdate", "compositionend", "focusout"];
    for (const type of heard) addEventListener(type, composes);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("resize", redraw);
      for (const type of heard) removeEventListener(type, composes);
      unfinished.current = null;
    };
  }, [!sign]);
  return {
    query,
    /** The words without the "@" and what is typed after it. */
    rest: sign ? words.slice(0, sign.from) + words.slice(caret) : words,
    /** The "@" is a button's, not typed. */
    byButton: !!sign?.put,
    put,
    close,
    /** Nothing has the name that was typed: ends the menu, unless the name is still being composed. */
    nothing: () => void ((unfinished.current && unfinished.current === field.current) || close()),
    toggle: () => {
      if (sign) return close();
      const to = Math.min(caret, words.length);
      // Apart from the word before it: what is named within a word is no tag.
      const gap = to && !/\s/.test(words[to - 1]!) ? " " : "";
      const from = to + gap.length;
      onWords(`${words.slice(0, to)}${gap}@${words.slice(to)}`);
      setSign({ from, put: true });
      move(from + 1);
      // With a finger the keyboard stays away: the menu is there to be pressed.
      if (matchMedia("(pointer: fine)").matches) field.current!.focus();
    },
    /** The field's new words, as they are typed. */
    typed: ({ value, selectionStart: to }: Field) => {
      moved.current = undefined;
      onWords(value);
      setCaret(to);
      if (!sign && value.length === words.length + 1 && value[to - 1] === "@" && (to < 2 || /\s/.test(value[to - 2]!))) setSign({ from: to - 1 });
    },
    selected: (el: Field) => {
      const to = moved.current;
      moved.current = undefined;
      if (to === undefined || el.value !== words) return setCaret(el.selectionStart);
      el.setSelectionRange(to, to);
    },
  };
}
