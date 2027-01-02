import { useState, type KeyboardEvent } from 'react';
import { cx } from './shared/cx';

/** One heading of the page. */
export interface DocOutlineHeading {
  /** Identifies the heading, usually its block's id. */
  id: string;
  /** The heading's text. */
  text: string;
  /** Its level: 1 for the largest. */
  level: 1 | 2 | 3;
}

export interface DocOutlineProps {
  /** The page's headings, in order. */
  headings: DocOutlineHeading[];
  /** The heading being read, or every heading on screen. */
  current?: string | string[];
  /** Called with a heading's id when it is pressed; scroll the page to it. */
  onSelect?: (id: string) => void;
  /** `list` names every heading, set in by level; `rail` is one tick per heading, for the page's edge. Default `list`. */
  variant?: 'list' | 'rail';
  /** The outline's name for assistive technology. Default "On this page". */
  label?: string;
  /** Extra class names for the root. */
  className?: string;
}

const STEPS: Record<string, (index: number, count: number) => number> = {
  ArrowDown: (index, count) => Math.min(index + 1, count - 1),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_index, count) => count - 1,
};

/** The open page's headings, the ones on screen marked. The outline is one tab stop: the arrow keys, Home and End move along it. */
export function DocOutline({ headings, current, onSelect, variant = 'list', label = 'On this page', className }: DocOutlineProps) {
  const [focused, setFocused] = useState<string | null>(null);
  if (headings.length === 0) return null;

  const inView = new Set(current == null ? [] : Array.isArray(current) ? current : [current]);
  const top = Math.min(...headings.map((heading) => heading.level));
  const tabStop = headings.find((heading) => heading.id === focused)?.id ?? headings.find((heading) => inView.has(heading.id))?.id ?? headings[0]?.id;

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = STEPS[event.key];
    if (!step) return;
    const buttons = [...event.currentTarget.querySelectorAll('button')];
    const index = buttons.findIndex((button) => button === document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    const next = buttons[step(index, buttons.length)];
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <nav className={cx('os-doc-outline', 'os-doc-outline-' + variant, className)} aria-label={label} onKeyDown={onKeyDown}>
      {headings.map((heading) => {
        const here = inView.has(heading.id);
        const shared = {
          type: 'button' as const,
          tabIndex: heading.id === tabStop ? 0 : -1,
          'aria-current': here ? ('location' as const) : undefined,
          onFocus: () => setFocused(heading.id),
          onBlur: () => setFocused(null),
          onClick: () => onSelect?.(heading.id),
        };
        return variant === 'rail' ? (
          <button key={heading.id} {...shared} className="os-doc-outline-tick" aria-label={heading.text} title={heading.text}>
            <span className="os-doc-outline-mark" style={{ width: 12 - (heading.level - top) * 3 }} />
          </button>
        ) : (
          <button
            key={heading.id}
            {...shared}
            className={cx('os-doc-outline-row', heading.level > top && 'is-sub')}
            dir="auto"
            style={{ paddingInlineStart: 8 + (heading.level - top) * 12 }}
          >
            <span className="os-doc-outline-dot" aria-hidden />
            <span className="os-doc-outline-text">{heading.text}</span>
          </button>
        );
      })}
    </nav>
  );
}
