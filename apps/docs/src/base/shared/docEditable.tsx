import { createElement, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type Ref } from 'react';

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

/** A plain-text `contentEditable` element owned by a parent: it reports its text on input, and only writes to the DOM
    when the value it is given differs from what is there, so the caret stays put while typing. */
export function DocEditable({ as = 'div', value, onChange, placeholder, readOnly, label, className, onKeyDown, onFocus, onBlur, innerRef }: DocEditableProps) {
  const ref = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== value) el.textContent = value;
  }, [value]);

  return createElement(as, {
    ref: (el: HTMLElement | null) => {
      ref.current = el;
      if (typeof innerRef === 'function') innerRef(el);
      else if (innerRef) (innerRef as { current: HTMLElement | null }).current = el;
    },
    className,
    contentEditable: readOnly ? undefined : 'plaintext-only',
    suppressContentEditableWarning: true,
    'aria-label': label,
    'aria-placeholder': placeholder,
    'data-placeholder': placeholder,
    'data-empty': value === '' ? '' : undefined,
    spellCheck: true,
    onInput: (event: { currentTarget: HTMLElement }) => {
      const el = event.currentTarget;
      /* A browser leaves a lone <br> in an emptied element; the model holds "". */
      const text = el.textContent ?? '';
      if (text === '' && el.firstChild) el.textContent = '';
      onChange?.(text);
    },
    onKeyDown,
    onFocus,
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
