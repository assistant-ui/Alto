import { createElement, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type Ref } from 'react';
import { selectIn, selectionIn, wordsIn } from 'alto-ui/field-words';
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

/** Puts a text into an element. A line that is empty at its end is drawn by one more break (wordsIn). */
function putWords(el: HTMLElement, text: string) {
  el.textContent = text.replace(/\n$/, '\n\n');
}

/** How Undo reads and writes the words (alto-ui/own-undo). */
const WORDS = {
  read: wordsIn,
  caret: (el: HTMLElement) => selectionIn(el)?.[1] ?? wordsIn(el).length,
  editable: (el: HTMLElement) => el.isContentEditable,
  again: (el: HTMLElement) => (el.dataset.name ? document.querySelector<HTMLElement>(`[data-name="${el.dataset.name}"]`) : null),
  write(el: HTMLElement, text: string, caret: number) {
    putWords(el, text);
    selectIn(el, caret);
    el.scrollIntoView({ block: 'nearest' });
  },
};

/** A plain-text `contentEditable` element owned by a parent: it reports its text on input, and only writes to the DOM
    when the value it is given differs from what is there, so the caret stays put while typing. */
export function DocEditable({ as = 'div', value, onChange, placeholder, readOnly, label, name, className, onKeyDown, onFocus, onBlur, innerRef }: DocEditableProps) {
  const ref = useRef<HTMLElement | null>(null);

  /* What the element shows: `value`, but for a word being composed, when what someone else writes waits. */
  const shown = useRef(value);
  const composing = useRef(false);
  /* Undo in it, once the person has been in it. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLElement>>>(undefined);
  /* Whether `value` is the answer to what was put in here. */
  const own = useRef(false);
  /* Goes up to show `value` again though it is the same. */
  const [again, showAgain] = useState(0);
  const show = () => {
    const el = ref.current;
    if (!el || composing.current) return;
    const was = wordsIn(el);
    /* Safari brings several lines in an event each, and loses the rest where the element is written in between (the title, whose breaks become spaces). */
    const wait = own.current && was !== value;
    own.current = false;
    if (wait) return void setTimeout(() => showAgain((n) => n + 1));
    shown.current = value;
    if (was === value) return;
    const at = selectionIn(el);
    const places = at && carriedSelection(was, value, ...at);
    putWords(el, value);
    /* The caret stays where it is in the words. */
    if (places) selectIn(el, ...places);
    undo.current?.heard();
  };
  /* Another kind of block is another element, but not under a word being composed, which would break. What is written into the old one goes on in the new one, with the caret where it was. */
  const held = useRef<[number, number]>(undefined);
  const tag = useRef(as);
  const now = composing.current ? tag.current : as;
  useLayoutEffect(() => {
    const at = tag.current === now ? undefined : held.current;
    if (tag.current !== now) own.current = false;
    tag.current = now;
    held.current = undefined;
    const was = shown.current;
    show();
    const el = ref.current;
    if (!at || !el) return;
    el.focus({ preventScroll: true });
    selectIn(el, ...carriedSelection(was, value, ...at));
  }, [value, now, again]);

  return createElement(now, {
    ref: (el: HTMLElement | null) => {
      if (!el) held.current = ref.current && document.activeElement === ref.current ? selectionIn(ref.current) : undefined;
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
      own.current = true;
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
