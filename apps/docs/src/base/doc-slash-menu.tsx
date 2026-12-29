import { Fragment, useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { Icon, type IconName } from './icon';
import { cx } from './shared/cx';
import { useControlled } from './shared/use-controlled';

/** The kinds of block a document page holds. */
export type DocBlockType = 'paragraph' | 'h1' | 'h2' | 'h3' | 'check' | 'bullet' | 'numbered' | 'quote' | 'callout' | 'code' | 'divider' | 'table';

/** Each block type's name, as menus show it. */
export const DOC_BLOCK_LABELS: Record<DocBlockType, string> = {
  paragraph: 'Text',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  check: 'To-do list',
  bullet: 'Bulleted list',
  numbered: 'Numbered list',
  quote: 'Quote',
  callout: 'Callout',
  code: 'Code',
  divider: 'Divider',
  table: 'Table',
};

/** Each block type's icon. */
export const DOC_BLOCK_ICONS: Record<DocBlockType, IconName> = {
  paragraph: 'text',
  h1: 'heading-01',
  h2: 'heading-02',
  h3: 'heading-03',
  check: 'check-list',
  bullet: 'left-to-right-list-bullet',
  numbered: 'left-to-right-list-number',
  quote: 'quote-down',
  callout: 'information-circle',
  code: 'source-code',
  divider: 'minus-sign',
  table: 'grid-table',
};

/** The block types a text block can turn into, in menu order. */
export const DOC_TEXT_BLOCKS: readonly DocBlockType[] = ['paragraph', 'h1', 'h2', 'h3', 'check', 'bullet', 'numbered', 'quote', 'callout', 'code'];

export interface DocSlashItem {
  /** Identifies the row; a block row's id is its `DocBlockType`. */
  id: string;
  /** The row's name. */
  label: string;
  /** A few words at the end of the row. */
  description?: string;
  /** The heading the row sits under. Rows of one group must be next to each other. */
  group: string;
  /** The 16px icon before the name. */
  icon: IconName;
  /** Extra words the typed query may match, lower case. */
  keywords?: string;
}

const BASIC: readonly [DocBlockType, string, string][] = [
  ['paragraph', 'Plain writing', 'paragraph plain body'],
  ['h1', 'Large section heading', 'title h1 large #'],
  ['h2', 'Medium section heading', 'subtitle h2 medium ##'],
  ['h3', 'Small section heading', 'h3 small ###'],
  ['check', 'Tasks you can tick off', 'todo to-do task checkbox'],
  ['bullet', 'A simple list', 'unordered ul points'],
  ['numbered', 'A list in order', 'ordered ol steps number'],
  ['quote', 'A passage set apart', 'blockquote citation'],
  ['callout', 'A note that stands out', 'note info aside tip'],
  ['code', 'A block of code', 'snippet pre monospace'],
  ['table', 'Rows and columns', 'grid rows columns cells'],
  ['divider', 'A line between sections', 'horizontal rule line separator hr'],
];

/** The block rows alone, under "Basic". */
export const DOC_SLASH_BLOCKS: DocSlashItem[] = BASIC.map(([type, description, keywords]) => ({
  id: type,
  label: DOC_BLOCK_LABELS[type],
  description,
  group: 'Basic',
  icon: DOC_BLOCK_ICONS[type],
  keywords,
}));

/** The whole menu as Agentbase has it: the assistant, a subpage, then the blocks. */
export const DOC_SLASH_ITEMS: DocSlashItem[] = [
  { id: 'assistant', label: 'Ask the assistant', description: 'Write or edit this page', group: 'Assistant', icon: 'sparkles', keywords: 'ai chat write generate edit' },
  { id: 'page', label: 'Page', description: 'A new page inside this one', group: 'Pages', icon: 'file-01', keywords: 'subpage sub-page new nested' },
  ...DOC_SLASH_BLOCKS,
];

/** The rows a typed query leaves: those whose name or keywords contain it. */
export function filterSlashItems(items: readonly DocSlashItem[], query = ''): DocSlashItem[] {
  const search = query.trim().toLowerCase();
  if (!search) return [...items];
  return items.filter((item) => item.label.toLowerCase().includes(search) || (item.keywords ?? '').includes(search));
}

/** Moves a highlight through a list of `count` rows for an arrow, Home or End key; `null` for any other key. */
export function stepSlashHighlight(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowDown') return (index + 1) % count;
  if (key === 'ArrowUp') return (index - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export interface DocSlashMenuProps {
  /** What was typed after the "/". Rows are filtered by it. */
  query?: string;
  /** The rows before filtering. Default: `DOC_SLASH_ITEMS`. */
  items?: readonly DocSlashItem[];
  /** Called with the row that was picked, by click or Enter. */
  onPick?: (item: DocSlashItem) => void;
  /** Index, among the filtered rows, of the row under the keyboard. Pass it with onHighlightChange when an editor owns the keys. */
  highlighted?: number;
  /** The highlighted index at first, when uncontrolled. Default 0. */
  defaultHighlighted?: number;
  /** Called when the highlight moves, by pointer or key. */
  onHighlightChange?: (index: number) => void;
  /** Called on Escape while the menu itself has the keyboard. */
  onDismiss?: () => void;
  /** Width in pixels. Default 320. */
  width?: number;
  /** The tallest it grows before its rows scroll, in pixels. Default 352. */
  maxHeight?: number;
  /** Accessible name. Default "Insert a block". */
  label?: string;
  /** Extra class names for the menu. */
  className?: string;
  /** Inline styles for the menu. It renders in place: where it sits is the parent's. */
  style?: CSSProperties;
}

/** The menu that typing "/" opens in a document: block types in groups, narrowed by what is typed. It renders in
    place and holds no open state: mount it while it should show. With no matching row it renders nothing, as in Agentbase.
    Written by hand because the editor keeps the caret while this list is open, so the list follows a highlight index
    instead of taking focus; UI SDK's Menu would take it. Focused on its own, it handles the arrows, Enter and Escape itself. */
export function DocSlashMenu({ query = '', items = DOC_SLASH_ITEMS, onPick, highlighted, defaultHighlighted = 0, onHighlightChange, onDismiss, width = 320, maxHeight = 352, label = 'Insert a block', className, style }: DocSlashMenuProps) {
  const rows = useMemo(() => filterSlashItems(items, query), [items, query]);
  const [index, setIndex] = useControlled(highlighted, defaultHighlighted, onHighlightChange);
  const current = rows.length === 0 ? -1 : Math.min(Math.max(index, 0), rows.length - 1);
  const list = useRef<HTMLDivElement>(null);

  /* Keeps the highlighted row in view as the keyboard moves it. */
  useEffect(() => {
    const row = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const box = list.current;
    if (!row || !box) return;
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop - 34;
    else if (row.offsetTop + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = row.offsetTop + row.offsetHeight - box.clientHeight + 6;
  }, [current]);

  if (rows.length === 0) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = stepSlashHighlight(event.key, current, rows.length);
    if (next != null) {
      event.preventDefault();
      setIndex(next);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const row = rows[current];
      if (row) onPick?.(row);
    } else if (event.key === 'Escape') {
      onDismiss?.();
    }
  };

  return (
    <div
      ref={list}
      className={cx('os-doc-slash', className)}
      role="listbox"
      aria-label={label}
      aria-activedescendant={current >= 0 ? `os-doc-slash-${rows[current].id}` : undefined}
      tabIndex={0}
      style={{ width, maxHeight, ...style }}
      onKeyDown={onKeyDown}
    >
      {rows.map((row, i) => {
        const startsGroup = row.group !== rows[i - 1]?.group;
        return (
          <Fragment key={row.id}>
            {startsGroup && i > 0 ? <div className="os-doc-slash-sep" role="presentation" /> : null}
            {startsGroup ? (
              <div className="os-doc-slash-group" role="presentation">
                {row.group}
              </div>
            ) : null}
            <div
              id={`os-doc-slash-${row.id}`}
              className="os-doc-slash-item"
              role="option"
              aria-selected={i === current}
              onPointerMove={() => {
                if (i !== current) setIndex(i);
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onPick?.(row)}
            >
              <Icon name={row.icon} size={16} />
              <span className="os-doc-slash-label">{row.label}</span>
              {row.description ? <span className="os-doc-slash-desc">{row.description}</span> : null}
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
