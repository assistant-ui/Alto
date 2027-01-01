import { createElement, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type Ref } from 'react';
import { carriedSelection, lay } from 'alto-ui/lay';
import { ownUndo } from 'alto-ui/own-undo';

export interface DocEditableProps {
  /** The element to render. Default `div`. */
  as?: 'div' | 'p' | 'h1' | 'h2' | 'h3' | 'h4' | 'li' | 'blockquote' | 'pre' | 'span';
  /** The text it holds. */
  value: string;
  /** Called with the whole text after each edit. */
  onChange?: (value: string) => void;
  /** Shown while the text is empty. */
  placeholder?: string;
  /** Stops editing. */
  readOnly?: boolean;
  /** Accessible name, for an element with no role of its own such as a table cell's text. Leave it out on a heading or paragraph. */
  label?: string;
  /** Names it among the page's fields, so its Undo goes on in the element drawn in its place. */
  name?: string;
  /** Class names for the element. */
  className?: string;
  /** Called on a key press, before the browser acts on it. */
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  /** Called when the caret enters. */
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  /** Called when the caret leaves. */
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  /** Receives the element. */
  innerRef?: Ref<HTMLElement>;
}

/** Puts a text into an element. */
function putWords(el: HTMLElement, text: string) {
  el.textContent = text;
  if (el.tagName === 'PRE' && text.endsWith('\n')) el.append(document.createElement('br'));
}

/** How Undo reads and writes the words (alto-ui/own-undo). */
const WORDS = {
  read: wordsIn,
  caret: (el: HTMLElement) => caretIn(el)?.[1] ?? wordsIn(el).length,
  editable: (el: HTMLElement) => el.isContentEditable,
  again: (el: HTMLElement) => (el.dataset.name ? document.querySelector<HTMLElement>(`[data-name="${el.dataset.name}"]`) : null),
  write(el: HTMLElement, text: string, caret: number) {
    putWords(el, text);
    window.getSelection()?.collapse(el.firstChild ?? el, el.firstChild ? caret : 0);
    el.scrollIntoView({ block: 'nearest' });
  },
};

/** An element's text. In code, Enter inserts a <br> (Chromium) or a newline (WebKit), and one more at the end holds the caret on the last line: that one isn't part of the text. */
export function wordsIn(el: HTMLElement): string {
  if (el.tagName !== 'PRE') return el.textContent ?? '';
  return ((el.childElementCount ? el.innerText : el.textContent) ?? '').replace(/\n$/, '');
}

/** Where the selection starts and ends in an element's text (wordsIn), or null when it isn't in it. */
export function caretIn(el: HTMLElement): [number, number] | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !el.contains(selection.anchorNode) || !el.contains(selection.focusNode)) return null;
  const { startContainer, startOffset, endContainer, endOffset } = selection.getRangeAt(0);
  const before = (node: Node, offset: number) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.setEnd(node, offset);
    let at = range.toString().length;
    if (el.tagName === 'PRE') {
      for (const br of el.querySelectorAll('br')) {
        if (br === el.lastChild || !range.intersectsNode(br)) break;
        at++;
      }
    }
    return at;
  };
  return [before(startContainer, startOffset), before(endContainer, endOffset)];
}

/** A plain-text `contentEditable` element owned by a parent: it reports its text on input, and only writes to the DOM
    when the value it is given differs from what is there, so the caret stays put while typing. */
export function DocEditable({ as = 'div', value, onChange, placeholder, readOnly, label, name, className, onKeyDown, onFocus, onBlur, innerRef }: DocEditableProps) {
  const ref = useRef<HTMLElement | null>(null);

  /* What the element shows: `value`, but for a word being composed, when what someone else writes waits. */
  const shown = useRef(value);
  const composing = useRef(false);
  /* Undo in it, once the person has been in it. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLElement>>>(undefined);
  /* Goes up to show `value` again though it is the same. */
  const [again, showAgain] = useState(0);
  const show = () => {
    const el = ref.current;
    if (!el || composing.current) return;
    const was = wordsIn(el);
    shown.current = value;
    if (was === value) return;
    const at = caretIn(el);
    const places = at && carriedSelection(was, value, ...at);
    putWords(el, value);
    /* The caret stays where it is in the words. */
    const words = el.firstChild ?? el;
    if (places) window.getSelection()?.setBaseAndExtent(words, places[0], words, places[1]);
    undo.current?.heard();
  };
  /* Another kind of block is another element, but not under a word being composed, which would break. What is written into the old one goes on in the new one, with the caret where it was. */
  const held = useRef<[number, number] | null>(null);
  const tag = useRef(as);
  const now = composing.current ? tag.current : as;
  useLayoutEffect(() => {
    const at = tag.current === now ? null : held.current;
    tag.current = now;
    held.current = null;
    const was = shown.current;
    show();
    const el = ref.current;
    if (!at || !el) return;
    el.focus({ preventScroll: true });
    const words = el.firstChild ?? el;
    const [start, end] = carriedSelection(was, value, ...at);
    window.getSelection()?.setBaseAndExtent(words, start, words, end);
  }, [value, now, again]);

  return createElement(now, {
    ref: (el: HTMLElement | null) => {
      if (!el) held.current = ref.current && document.activeElement === ref.current ? caretIn(ref.current) : null;
      ref.current = el;
      if (el) undo.current?.move(el);
      if (typeof innerRef === 'function') innerRef(el);
      else if (innerRef) (innerRef as { current: HTMLElement | null }).current = el;
    },
    className,
    contentEditable: readOnly ? undefined : 'plaintext-only',
    suppressContentEditableWarning: true,
    'aria-label': label,
    'aria-placeholder': placeholder,
    'data-name': name,
    'data-placeholder': placeholder,
    'data-empty': value === '' ? '' : undefined,
    spellCheck: true,
    onInput: (event: { currentTarget: HTMLElement; nativeEvent: InputEvent }) => {
      const el = event.currentTarget;
      /* A browser leaves a lone <br> in an emptied element; the model holds "". */
      const text = wordsIn(el);
      if (text === '' && el.firstChild) el.textContent = '';
      const words = shown.current === value ? text : lay(shown.current, text, value, true).text;
      shown.current = text;
      onChange?.(words);
      /* The end of a composition in Firefox: what someone else wrote meanwhile is the value already, and still to be shown. */
      if (!composing.current && event.nativeEvent.inputType === 'insertCompositionText' && words === value) showAgain((n) => n + 1);
    },
    onCompositionStart: () => (composing.current = true),
    onCompositionEnd: () => {
      composing.current = false;
      /* Firefox tells of the last of it only after this, by an input event. */
      if (ref.current && wordsIn(ref.current) === shown.current) as === now ? show() : showAgain((n) => n + 1);
    },
    onKeyDown,
    onFocus: (event: FocusEvent<HTMLElement>) => {
      undo.current = ownUndo(event.currentTarget, WORDS);
      onFocus?.(event);
    },
    onBlur,
  });
}

/** Puts the caret at the start or end of an element. */
export function placeCaret(el: HTMLElement | null, at: 'start' | 'end' = 'end') {
  if (!el) return;
  el.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(at === 'start');
  selection.removeAllRanges();
  selection.addRange(range);
}
