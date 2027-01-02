import { memo, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type RefObject, type SetStateAction } from 'react';
import { commitFirst, composing, escapes } from 'alto-ui/keys';
import type { TableIds } from 'alto-ui/tables';
import { DocBlockHandle } from './doc-block-handle';
import { DocSelectionToolbar, type DocTextFormat } from './doc-selection-toolbar';
import { DOC_BLOCK_LABELS, DOC_SLASH_BLOCKS, DOC_TEXT_BLOCKS, DocSlashMenu, filterSlashItems, type DocBlockType, type DocSlashItem } from './doc-slash-menu';
import { DocTable } from './doc-table';
import { Icon } from './icon';
import { cx } from './shared/cx';
import { caretIn, DocEditable, placeCaret } from './shared/doc-editable';
import { useControlled } from './shared/use-controlled';

export interface DocBlock {
  /** Identifies the block; stable across edits. */
  id: string;
  /** What kind of block it is. */
  type: DocBlockType;
  /** Its text, plain. A divider and a table have none. */
  text?: string;
  /** Whether a to-do is ticked. */
  checked?: boolean;
  /** A table's cells, row by row. */
  rows?: string[][];
  /** An id for each of its rows and columns. */
  ids?: TableIds;
  /** Marks set on the whole block. This stand-in has no marks on part of a block. */
  marks?: DocTextFormat[];
}

export interface DocEditorSelection {
  /** The block the selected text is in. */
  blockId: string;
  /** The selected text. */
  text: string;
}

export interface DocEditorProps {
  /** The page's blocks, in order. Pass it with onChange to own them yourself. */
  value?: DocBlock[];
  /** The blocks at first, when uncontrolled. Default: one empty paragraph. */
  defaultValue?: DocBlock[];
  /** Called with the whole list after any edit. */
  onChange?: (blocks: DocBlock[], moving?: string) => void;
  /** The page's title. Pass it with onTitleChange to own it yourself. */
  title?: string;
  /** The title at first, when uncontrolled. */
  defaultTitle?: string;
  /** Called with the title as it is typed. */
  onTitleChange?: (title: string) => void;
  /** Shown in the title while it is empty. Default "Untitled". */
  titlePlaceholder?: string;
  /** The page's icon above the title: a glyph, or a button that opens an icon picker. */
  icon?: ReactNode;
  /** A slot above the page, for a top bar. */
  header?: ReactNode;
  /** A slot beside the page, for an outline or the comments. */
  aside?: ReactNode;
  /** Stops editing and hides the handles, the "/" menu and the selection toolbar. */
  readOnly?: boolean;
  /** The rows of the "/" menu. Default: the block types. A row whose id is not a block type is handed to onSlashPick. */
  slashItems?: readonly DocSlashItem[];
  /** Called with a "/" menu row that is not a block type, such as "Ask the assistant", and the block it was typed in. */
  onSlashPick?: (item: DocSlashItem, blockId: string) => void;
  /** Called by Comment in the selection toolbar. The button only shows when this is given. */
  onComment?: (selection: DocEditorSelection) => void;
  /** Called by Ask AI in the selection toolbar. The button only shows when this is given. */
  onAskAI?: (selection: DocEditorSelection) => void;
  /** Called with a block's id by "Copy link" in its menu. The row only shows when this is given. */
  onCopyLink?: (blockId: string) => void;
  /** Accessible name of the page. Default "Document". */
  label?: string;
  /** Extra class names for the root. */
  className?: string;
}

let made = 0;
/** A new block with an id of its own. */
export function createDocBlock(type: DocBlockType = 'paragraph', text = ''): DocBlock {
  made += 1;
  const id = `b${Date.now().toString(36)}${made.toString(36)}`;
  if (type === 'divider') return { id, type };
  if (type === 'table') return { id, type, rows: Array.from({ length: 3 }, () => ['', '', '']) };
  return { id, type, text };
}

const isList = (type: DocBlockType) => type === 'bullet' || type === 'numbered' || type === 'check';
const isText = (type: DocBlockType) => type !== 'divider' && type !== 'table';
const isBlockType = (id: string): id is DocBlockType => id in DOC_BLOCK_LABELS;

const TAGS = { paragraph: 'p', h1: 'h2', h2: 'h3', h3: 'h4', quote: 'blockquote', code: 'pre', check: 'div', bullet: 'div', numbered: 'div', callout: 'div' } as const;

const PLACEHOLDERS: Partial<Record<DocBlockType, string>> = {
  paragraph: 'Write, or press / for blocks',
  h1: 'Heading 1',
  h2: 'Heading 2',
  h3: 'Heading 3',
  check: 'To-do',
  bullet: 'List',
  numbered: 'List',
  quote: 'Quote',
  callout: 'Callout',
  code: 'Code',
};

/* How many characters of an element come before the caret. */
function caretOffset(el: HTMLElement): number {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return (el.textContent ?? '').length;
  const range = selection.getRangeAt(0);
  if (!el.contains(range.startContainer)) return (el.textContent ?? '').length;
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  return before.toString().length;
}

const START: DocBlock[] = [{ id: 'b0', type: 'paragraph', text: '' }];

/** What a row calls. */
interface RowCalls {
  update(id: string, patch: Partial<DocBlock>): void;
  insertAfter(index: number, block: DocBlock, at?: 'start' | 'end'): void;
  turnInto(index: number, type: DocBlockType): void;
  remove(index: number): void;
  move(index: number, by: -1 | 1): void;
  onText(block: DocBlock, text: string): void;
  onKeyDown(block: DocBlock, index: number): (event: KeyboardEvent<HTMLElement>) => void;
  onCopyLink?(blockId: string): void;
}

interface DocRowProps {
  block: DocBlock;
  index: number;
  last: boolean;
  only: boolean;
  /** Its number in a numbered list. */
  number: number;
  readOnly?: boolean;
  canCopyLink: boolean;
  /** The "/" menu, while it is open in this row. */
  menu: ReactNode;
  elements: RefObject<Map<string, HTMLElement>>;
  setSlash: Dispatch<SetStateAction<{ id: string; index: number } | null>>;
  /** As of the last render: a row drawn long ago would call with the blocks of then. */
  latest: RefObject<RowCalls>;
}

/* One block of the page. It is drawn again only when what it is given changes: drawing all of a long page at every key is slow.
   It isn't made inside DocEditor, as a function made there keeps that whole render in memory for as long as the row stays. */
const DocRow = memo(function DocRow({ block, index, last, only, number, readOnly, canCopyLink, menu, elements, setSlash, latest }: DocRowProps) {
  const marks = (block.marks ?? []).map((mark) => `is-${mark}`);
  const text = isText(block.type) ? (
    <DocEditable
      as={TAGS[block.type as keyof typeof TAGS]}
      name={block.id}
      className={cx('os-doc-editor-text', ...marks)}
      value={block.text ?? ''}
      placeholder={PLACEHOLDERS[block.type]}
      readOnly={readOnly}
      innerRef={(el) => {
        if (el) {
          el.dataset.docBlock = block.id;
          elements.current.set(block.id, el);
        } else elements.current.delete(block.id);
      }}
      onChange={(next) => latest.current.onText(block, next)}
      onKeyDown={(event) => latest.current.onKeyDown(block, index)(event)}
      onBlur={() => {
        setSlash((at) => (at?.id === block.id ? null : at));
      }}
    />
  ) : null;
  return (
    <div key={block.id} dir={text ? 'auto' : undefined} className={cx('os-doc-editor-row', `is-${block.type}`, block.checked && 'is-checked', only && 'is-only')}>
      {readOnly ? null : (
        <DocBlockHandle
          blockType={block.type}
          onInsertBelow={() => latest.current.insertAfter(index, createDocBlock(isList(block.type) ? block.type : 'paragraph'))}
          onTurnInto={(type) => latest.current.turnInto(index, type)}
          onDuplicate={() => latest.current.insertAfter(index, { ...block, id: createDocBlock().id, rows: block.rows?.map((row) => [...row]) }, 'end')}
          onCopyLink={canCopyLink ? () => latest.current.onCopyLink?.(block.id) : undefined}
          onMoveUp={index > 0 ? () => latest.current.move(index, -1) : undefined}
          onMoveDown={last ? undefined : () => latest.current.move(index, 1)}
          onDelete={() => latest.current.remove(index)}
        />
      )}
      {block.type === 'divider' ? <hr className="os-doc-editor-rule" /> : null}
      {block.type === 'table' ? <DocTable id={block.id} value={block.rows ?? []} ids={block.ids} readOnly={readOnly} onChange={(rows, ids) => latest.current.update(block.id, { rows, ids })} /> : null}
      {block.type === 'check' ? (
        <input
          type="checkbox"
          className="os-doc-editor-check"
          checked={!!block.checked}
          disabled={readOnly}
          aria-label={block.text ? `Done: ${block.text}` : 'Done'}
          onChange={(event) => latest.current.update(block.id, { checked: event.target.checked })}
        />
      ) : null}
      {block.type === 'bullet' ? <span className="os-doc-editor-marker" aria-hidden="true">•</span> : null}
      {block.type === 'numbered' ? <span className="os-doc-editor-marker" aria-hidden="true">{number}.</span> : null}
      {block.type === 'callout' ? <Icon name="information-circle" size={18} className="os-doc-editor-callout-icon" /> : null}
      {text}
      {menu}
    </div>
  );
});

/** The page of a document: an icon, a title and a list of typed blocks, with slots for a top bar and a side panel.
    Each text block is a plain `contentEditable` element that reports its text as it is typed. Enter splits the block
    at the caret (a list goes on, anything else is followed by a paragraph; Enter in an empty list item ends the list),
    Backspace in an empty block removes it, "/" in an empty block opens DocSlashMenu, selecting text shows
    DocSelectionToolbar, hovering a block shows DocBlockHandle, and Alt with an arrow moves the block.

    This is a light stand-in for Agentbase's Lexical editor, not a port of it. It does not have: marks on part of a
    block (bold and the rest apply to the whole block and are kept in `marks`), links and page links in text, the "@"
    page menu, undo history beyond the browser's own inside one block, paste handling (a paste arrives as plain text
    in one block), Markdown shortcuts, nested lists, selection across blocks as one edit, Backspace joining a block to
    the one before, drag to reorder, the assistant writing into the page with its caret and name flag, collaborative
    cursors, comment highlights on a passage, or review tints on changed blocks. */
export function DocEditor({ value, defaultValue = START, onChange, title, defaultTitle = '', onTitleChange, titlePlaceholder = 'Untitled', icon, header, aside, readOnly, slashItems = DOC_SLASH_BLOCKS, onSlashPick, onComment, onAskAI, onCopyLink, label = 'Document', className }: DocEditorProps) {
  const [blocks, setBlocks] = useControlled(value, defaultValue, onChange);
  const [heading, setHeading] = useControlled(title, defaultTitle, onTitleChange);
  const [slash, setSlash] = useState<{ id: string; index: number } | null>(null);
  const [picked, setPicked] = useState<(DocEditorSelection & { top: number; left: number; below: boolean }) | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const focusNext = useRef<{ id: string; at: 'start' | 'end' } | null>(null);

  /* After a block is added, removed or retyped, the caret goes where the edit left it: in the same draw, as an effect still
     waiting from the draw before would look for it too early. */
  useLayoutEffect(() => {
    const next = focusNext.current;
    if (!next) return;
    focusNext.current = null;
    placeCaret(elements.current.get(next.id) ?? null, next.at);
  });

  /* The toolbar follows the selection while it is inside one text block of this page. */
  useEffect(() => {
    if (readOnly) return;
    const read = () => {
      const active = document.activeElement;
      if (active && (toolbar.current?.contains(active) || active.closest('[role="menu"]'))) return;
      const selection = window.getSelection();
      const root = page.current;
      if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !root) return setPicked(null);
      const range = selection.getRangeAt(0);
      const node = range.commonAncestorContainer;
      const block = (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>('[data-doc-block]');
      const text = selection.toString().trim();
      if (!block || !root.contains(block) || !text) return setPicked(null);
      const rect = range.getBoundingClientRect();
      const frame = root.getBoundingClientRect();
      const below = rect.top - frame.top < 48;
      setPicked({
        blockId: block.dataset.docBlock ?? '',
        text,
        below,
        top: (below ? rect.bottom + 8 : rect.top - 44) - frame.top + root.scrollTop,
        left: Math.min(Math.max(rect.left + rect.width / 2 - frame.left, 150), Math.max(150, frame.width - 150)),
      });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, [readOnly]);

  const update = (id: string, patch: Partial<DocBlock>) => setBlocks(blocks.map((block) => (block.id === id ? { ...block, ...patch } : block)));

  const insertAfter = (index: number, block: DocBlock, at: 'start' | 'end' = 'start') => {
    setBlocks([...blocks.slice(0, index + 1), block, ...blocks.slice(index + 1)]);
    if (isText(block.type)) focusNext.current = { id: block.id, at };
  };

  const turnInto = (index: number, type: DocBlockType) => {
    const block = blocks[index];
    if (type === 'divider' || type === 'table') {
      const made = createDocBlock(type);
      const last = index === blocks.length - 1;
      const after = last ? [createDocBlock()] : [];
      setBlocks([...blocks.slice(0, index), { ...made, id: block.id }, ...after, ...blocks.slice(index + 1)]);
      const next = last ? after[0] : blocks.slice(index + 1).find((item) => isText(item.type));
      if (next) focusNext.current = { id: next.id, at: 'start' };
      return;
    }
    setBlocks(blocks.map((item, i) => (i === index ? { id: item.id, type, text: item.text ?? '', marks: item.marks, checked: type === 'check' ? item.checked : undefined } : item)));
    focusNext.current = { id: block.id, at: 'end' };
  };

  const remove = (index: number) => {
    const rest = blocks.filter((_, i) => i !== index);
    const next = rest.length > 0 ? rest : [createDocBlock()];
    setBlocks(next);
    const before = [...next.slice(0, index)].reverse().find((item) => isText(item.type)) ?? next.find((item) => isText(item.type));
    if (before) focusNext.current = { id: before.id, at: 'end' };
  };

  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= blocks.length) return;
    const next = [...blocks];
    [next[index], next[to]] = [next[to], next[index]];
    if (value && onChange) onChange(next, blocks[index].id);
    else setBlocks(next);
  };

  const slashBlock = slash ? blocks.find((block) => block.id === slash.id) : undefined;
  const slashQuery = slashBlock?.text?.startsWith('/') ? slashBlock.text.slice(1) : null;
  const slashRows = slashQuery != null ? filterSlashItems(slashItems, slashQuery) : [];

  const pick = (item: DocSlashItem) => {
    if (!slash) return;
    const index = blocks.findIndex((block) => block.id === slash.id);
    setSlash(null);
    if (index < 0) return;
    if (isBlockType(item.id)) {
      if (item.id === 'divider' || item.id === 'table') turnInto(index, item.id);
      else {
        setBlocks(blocks.map((block, i) => (i === index ? { id: block.id, type: item.id as DocBlockType, text: '' } : block)));
        focusNext.current = { id: slash.id, at: 'end' };
      }
      return;
    }
    update(slash.id, { text: '' });
    onSlashPick?.(item, slash.id);
  };

  const onText = (block: DocBlock, text: string) => {
    update(block.id, { text });
    if (text === '/' && (block.text ?? '') === '') setSlash({ id: block.id, index: 0 });
    else if (slash?.id === block.id) setSlash(text.startsWith('/') ? { id: block.id, index: 0 } : null);
  };

  const onKeyDown = (block: DocBlock, index: number) => (event: KeyboardEvent<HTMLElement>) => {
    if (composing(event)) return;
    if (slash?.id === block.id && slashRows.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setSlash({ id: block.id, index: (slash.index + step + slashRows.length) % slashRows.length });
        return;
      }
      if (event.key === 'Enter') {
        if (commitFirst(event)) return;
        event.preventDefault();
        pick(slashRows[Math.min(slash.index, slashRows.length - 1)]);
        return;
      }
      if (escapes(event)) {
        event.preventDefault();
        setSlash(null);
        return;
      }
    }
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const by = event.key === 'ArrowUp' ? -1 : 1;
      if (!blocks[index + by]) return;
      move(index, by);
      focusNext.current = { id: block.id, at: 'end' };
      return;
    }
    const text = block.text ?? '';
    if (event.key === 'Enter' && !event.shiftKey && block.type !== 'code') {
      if (commitFirst(event)) return;
      event.preventDefault();
      if (text === '' && block.type !== 'paragraph') {
        turnInto(index, 'paragraph');
        return;
      }
      const [start, end = start] = caretIn(event.currentTarget) ?? [caretOffset(event.currentTarget)];
      const next = createDocBlock(isList(block.type) ? block.type : 'paragraph', text.slice(end));
      setBlocks([...blocks.slice(0, index), { ...block, text: text.slice(0, start) }, next, ...blocks.slice(index + 1)]);
      focusNext.current = { id: next.id, at: 'start' };
      return;
    }
    if (event.key === 'Backspace' && text === '') {
      event.preventDefault();
      if (block.type !== 'paragraph') turnInto(index, 'paragraph');
      else if (blocks.length > 1) remove(index);
    }
  };

  const pickedBlock = picked ? blocks.find((block) => block.id === picked.blockId) : undefined;
  const pickedIndex = pickedBlock ? blocks.indexOf(pickedBlock) : -1;

  const toggleMark = (format: DocTextFormat) => {
    if (!pickedBlock) return;
    const marks = pickedBlock.marks ?? [];
    update(pickedBlock.id, { marks: marks.includes(format) ? marks.filter((mark) => mark !== format) : [...marks, format] });
  };

  const now = { update, insertAfter, turnInto, remove, move, onText, onKeyDown, onCopyLink };
  const latest = useRef<RowCalls>(now);
  useLayoutEffect(() => {
    latest.current = now;
  });

  let number = 0;

  return (
    <div className={cx('os-doc-editor', readOnly && 'is-readonly', className)}>
      {header != null ? <div className="os-doc-editor-header">{header}</div> : null}
      <div className="os-doc-editor-main">
        <div className="os-doc-page" ref={page}>
          <main className="os-doc-page-column" aria-label={label}>
            {icon != null ? <div className="os-doc-page-icon">{icon}</div> : null}
            <DocEditable
              as="h1"
              name="$title"
              className="os-doc-page-title"
              value={heading}
              placeholder={titlePlaceholder}
              readOnly={readOnly}
              onChange={(text) => setHeading(text.replace(/\n/g, ' '))}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || composing(event) || commitFirst(event)) return;
                event.preventDefault();
                const first = blocks.find((block) => isText(block.type));
                if (first) placeCaret(elements.current.get(first.id) ?? null, 'start');
              }}
            />
            <div className="os-doc-editor-body">
              {blocks.map((block, index) => {
                number = block.type === 'numbered' ? number + 1 : 0;
                return (
                  <DocRow
                    key={block.id}
                    {...{ block, index, number, readOnly, elements, setSlash, latest }}
                    last={index === blocks.length - 1}
                    only={blocks.length === 1}
                    canCopyLink={!!onCopyLink}
                    menu={
                      slash?.id === block.id && slashQuery != null ? (
                        <DocSlashMenu
                          className="os-doc-editor-slash"
                          items={slashItems}
                          query={slashQuery}
                          highlighted={Math.min(slash.index, Math.max(0, slashRows.length - 1))}
                          onHighlightChange={(next) => setSlash({ id: block.id, index: next })}
                          onPick={pick}
                        />
                      ) : null
                    }
                  />
                );
              })}
            </div>
          </main>
          {picked && pickedBlock && !readOnly ? (
            <div ref={toolbar} className="os-doc-editor-float" style={{ top: picked.top, left: picked.left }}>
              <DocSelectionToolbar
                active={Object.fromEntries((pickedBlock.marks ?? []).map((mark) => [mark, true]))}
                onFormat={toggleMark}
                blockType={DOC_TEXT_BLOCKS.includes(pickedBlock.type) ? pickedBlock.type : undefined}
                onTurnInto={(type) => {
                  setPicked(null);
                  turnInto(pickedIndex, type);
                }}
                onComment={onComment ? () => onComment({ blockId: picked.blockId, text: picked.text }) : undefined}
                onAskAI={onAskAI ? () => onAskAI({ blockId: picked.blockId, text: picked.text }) : undefined}
                onDismiss={() => setPicked(null)}
              />
            </div>
          ) : null}
        </div>
        {aside != null ? <aside className="os-doc-editor-aside">{aside}</aside> : null}
      </div>
    </div>
  );
}
