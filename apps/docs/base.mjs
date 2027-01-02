#!/usr/bin/env node
// node apps/docs/base.mjs <a checkout of Base>: Docs' copy of the Base design system (github.com/aiellie/base), in
// src/base/. Base is an app that holds its components, not a package, so Docs keeps the ones it draws with:
//
//   - PARTS and every file they import, from Base's src/components, under kebab-case names (PARTS and ALTO have Base's own).
//   - icon.tsx with only the glyphs those files and Docs' own (src/*.tsx) name, so the bundle carries no others.
//   - base.css: Base's Alto tokens (the --os-* and --font-os-* of its tokens.css) and the rules of its appos.css (its name in Base) whose
//     classes those files use. Docs' src/styles.css loads it after UI SDK's layer.css, as Base's main.tsx does.
//
//   - ALTO's changes to those files: where Docs needs its copy to differ from Base.
//
// Run it again when Base changes or Docs needs another part (add it to PARTS). src/base is never edited by hand: a change
// goes in ALTO, in Base, or for a style in src/styles.css. base.css says at its top what the folder was when it was made
// (markOf). Where it isn't that any more, somebody changed it since, and a new copy would lose that: this stops, until it
// is run with --over.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { copiedSources } from "../../scripts/build/copied-sources.mjs";

const PARTS = ["DocEditor.tsx", "DocTopBar.tsx", "DocOutline.tsx"];

// What Docs changes in a file, as [Base's words, Docs' words]: Enter and Esc go by alto-ui/keys, so Enter works while macOS
// finishes a word. Base has no alto-ui. Each must be found exactly once, or the copy stops before it writes anything:
// Base changed there, so look again at what Docs needs.
const KEYS = ["from 'react';\n", "from 'react';\nimport { commitFirst, composing, escapes } from 'alto-ui/keys';\n"];
const COMPOSING = ["if (event.nativeEvent.isComposing) return;", "if (composing(event)) return;"];
// A row of Base's DocEditor, but for its "/" menu, and that menu.
const ROW = `                const marks = (block.marks ?? []).map((mark) => \`is-\${mark}\`);
                const text = isText(block.type) ? (
                  <DocEditable
                    as={TAGS[block.type as keyof typeof TAGS]}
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
                    onChange={(next) => onText(block, next)}
                    onKeyDown={onKeyDown(block, index)}
                    onBlur={() => {
                      if (slash?.id === block.id) setSlash(null);
                    }}
                  />
                ) : null;
                return (
                  <div key={block.id} className={cx('os-doc-editor-row', \`is-\${block.type}\`, block.checked && 'is-checked', blocks.length === 1 && 'is-only')}>
                    {readOnly ? null : (
                      <DocBlockHandle
                        blockType={block.type}
                        onInsertBelow={() => insertAfter(index, createDocBlock(isList(block.type) ? block.type : 'paragraph'))}
                        onTurnInto={(type) => turnInto(index, type)}
                        onDuplicate={() => insertAfter(index, { ...block, id: createDocBlock().id, rows: block.rows?.map((row) => [...row]) }, 'end')}
                        onCopyLink={onCopyLink ? () => onCopyLink(block.id) : undefined}
                        onMoveUp={index > 0 ? () => move(index, -1) : undefined}
                        onMoveDown={index < blocks.length - 1 ? () => move(index, 1) : undefined}
                        onDelete={() => remove(index)}
                      />
                    )}
                    {block.type === 'divider' ? <hr className="os-doc-editor-rule" /> : null}
                    {block.type === 'table' ? <DocTable value={block.rows ?? []} readOnly={readOnly} onChange={(rows) => update(block.id, { rows })} /> : null}
                    {block.type === 'check' ? (
                      <input
                        type="checkbox"
                        className="os-doc-editor-check"
                        checked={!!block.checked}
                        disabled={readOnly}
                        aria-label={block.text ? \`Done: \${block.text}\` : 'Done'}
                        onChange={(event) => update(block.id, { checked: event.target.checked })}
                      />
                    ) : null}
                    {block.type === 'bullet' ? <span className="os-doc-editor-marker" aria-hidden="true">•</span> : null}
                    {block.type === 'numbered' ? <span className="os-doc-editor-marker" aria-hidden="true">{number}.</span> : null}
                    {block.type === 'callout' ? <Icon name="information-circle" size={18} className="os-doc-editor-callout-icon" /> : null}
                    {text}
`;
const MENU = `                    {slash?.id === block.id && slashQuery != null ? (
                      <DocSlashMenu
                        className="os-doc-editor-slash"
                        items={slashItems}
                        query={slashQuery}
                        highlighted={Math.min(slash.index, Math.max(0, slashRows.length - 1))}
                        onHighlightChange={(next) => setSlash({ id: block.id, index: next })}
                        onPick={pick}
                      />
                    ) : null}
`;
const ROW_END = `                  </div>
                );
`;
const ALTO = {
  "DocBlockHandle.tsx": [
    ["from 'react';\n", "from 'react';\nimport { keys } from 'alto-ui/kit/tip';\n"],
    ['shortcut="⌥↑"', "shortcut={keys('alt+up')}"],
    ['shortcut="⌥↓"', "shortcut={keys('alt+down')}"],
  ],
  // Names with accents are found too.
  "DocSlashMenu.tsx": [
    ["import { Fragment,", "import { nameMatch } from 'alto-ui/find';\nimport { Fragment,"],
    ["item.label.toLowerCase().includes(search) || (item.keywords ?? '').includes(search)", "nameMatch(`${item.label} ${item.keywords ?? ''}`, search) !== undefined"],
  ],
  "DropdownMenu.tsx": [["/** appOS's Menu,", "/** Alto's Menu,"]],
  "DocOutline.tsx": [
    ["            style={{ paddingInlineStart:", '            dir="auto"\n            style={{ paddingInlineStart:'],
  ],
  "DocEditor.tsx": [
    ["onChange?: (blocks: DocBlock[]) => void;", "onChange?: (blocks: DocBlock[], moving?: string) => void;"],
    ["[next[index], next[to]] = [next[to], next[index]];\n    setBlocks(next);", "[next[index], next[to]] = [next[to], next[index]];\n    if (value && onChange) onChange(next, blocks[index].id);\n    else setBlocks(next);"],
    KEYS,
    COMPOSING,
    ["if (event.key === 'Enter') {\n", "if (event.key === 'Enter') {\n        if (commitFirst(event)) return;\n"],
    ["if (event.key === 'Escape') {", "if (escapes(event)) {"],
    ["block.type !== 'code') {\n", "block.type !== 'code') {\n      if (commitFirst(event)) return;\n"],
    ["if (event.key !== 'Enter') return;", "if (event.key !== 'Enter' || composing(event) || commitFirst(event)) return;"],
    // Enter, then a key at once: the caret is in the new line by then.
    ["import { useEffect, useRef,", "import { useEffect, useLayoutEffect, useRef,"],
    [
`  /* After a block is added, removed or retyped, the caret goes where the edit left it. */
  useEffect(`,
`  /* After a block is added, removed or retyped, the caret goes where the edit left it: in the same draw, as an effect still
     waiting from the draw before would look for it too early. */
  useLayoutEffect(`,
    ],
    // At the end of the page nothing moves or is drawn: the caret kept for that draw would go there at a later key, typed elsewhere.
    [
      "      move(index, event.key === 'ArrowUp' ? -1 : 1);\n",
      "      const by = event.key === 'ArrowUp' ? -1 : 1;\n      if (!blocks[index + by]) return;\n      move(index, by);\n",
    ],
    // Enter replaces a selection inside one block. Keep Base's single cut when the selection extends outside it.
    ["import { DocEditable, placeCaret }", "import { caretIn, DocEditable, placeCaret }"],
    [
      "const offset = caretOffset(event.currentTarget);",
      "const [start, end = start] = caretIn(event.currentTarget) ?? [caretOffset(event.currentTarget)];",
    ],
    ["text.slice(offset)", "text.slice(end)"],
    ["text.slice(0, offset)", "text.slice(0, start)"],
    // A row is a component of its own, drawn again only when what it is given changes.
    [
      `${ROW}${MENU}${ROW_END}`,
`                return (
                  <DocRow
                    key={block.id}
                    {...{ block, index, number, readOnly, elements, setSlash, latest }}
                    last={index === blocks.length - 1}
                    only={blocks.length === 1}
                    canCopyLink={!!onCopyLink}
                    menu={
${MENU.replace("{slash", "slash").replace(/}\n$/, "\n").replace(/^/gm, "  ").trimEnd()}
                    }
                  />
                );
`,
    ],
    [
`/** The page of a document: an icon`,
`/** What a row calls. */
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
${`${ROW}                    {menu}\n${ROW_END}`.replace(/^ {14}/gm, "")}});

/** The page of a document: an icon`,
    ],
    [
`  let number = 0;

  return (
`,
`  const now = { update, insertAfter, turnInto, remove, move, onText, onKeyDown, onCopyLink };
  const latest = useRef<RowCalls>(now);
  useLayoutEffect(() => {
    latest.current = now;
  });

  let number = 0;

  return (
`,
    ],
    ["import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode }", "import { memo, useEffect, useLayoutEffect, useRef, useState, type Dispatch, type KeyboardEvent, type ReactNode, type RefObject, type SetStateAction }"],
    ["blocks.length === 1 && 'is-only'", "only && 'is-only'"],
    ["if (slash?.id === block.id) setSlash(null);", "setSlash((at) => (at?.id === block.id ? null : at));"],
    ["=> onText(block, next)}", "=> latest.current.onText(block, next)}"],
    ["onKeyDown={onKeyDown(block, index)}", "onKeyDown={(event) => latest.current.onKeyDown(block, index)(event)}"],
    ["onInsertBelow={() => insertAfter(", "onInsertBelow={() => latest.current.insertAfter("],
    ["onTurnInto={(type) => turnInto(index, type)}", "onTurnInto={(type) => latest.current.turnInto(index, type)}"],
    ["onDuplicate={() => insertAfter(", "onDuplicate={() => latest.current.insertAfter("],
    ["onCopyLink ? () => onCopyLink(block.id)", "canCopyLink ? () => latest.current.onCopyLink?.(block.id)"],
    ["() => move(index, -1)", "() => latest.current.move(index, -1)"],
    ["index < blocks.length - 1 ? () => move(index, 1) : undefined", "last ? undefined : () => latest.current.move(index, 1)"],
    ["onDelete={() => remove(index)}", "onDelete={() => latest.current.remove(index)}"],
    ["onChange={(rows) => update(block.id, { rows })}", "onChange={(rows, ids) => latest.current.update(block.id, { rows, ids })}"],
    ["  rows?: string[][];\n", "  rows?: string[][];\n  /** An id for each of its rows and columns. */\n  ids?: TableIds;\n"],
    ["import { commitFirst, composing, escapes } from 'alto-ui/keys';\n", "import { commitFirst, composing, escapes } from 'alto-ui/keys';\nimport type { TableIds } from 'alto-ui/tables';\n"],
    ["=> update(block.id, { checked:", "=> latest.current.update(block.id, { checked:"],
    // A block that Undo or Redo brings back is another element: its name lets its typing's Undo go on there.
    ["      as={TAGS[block.type as keyof typeof TAGS]}\n", "      as={TAGS[block.type as keyof typeof TAGS]}\n      name={block.id}\n"],
    ["<DocTable value={block.rows ?? []}", "<DocTable id={block.id} value={block.rows ?? []} ids={block.ids}"],
    // A block's own words decide which side it starts on. Not the title's, nor a table's.
    ["<div key={block.id} className={cx('os-doc-editor-row',", "<div key={block.id} dir={text ? 'auto' : undefined} className={cx('os-doc-editor-row',"],
    // On paper there is only what is in <main>.
    ['<article className="os-doc-page-column"', '<main className="os-doc-page-column"'],
    ["</article>", "</main>"],
    ['              as="h1"\n', '              as="h1"\n              name="$title"\n'],
  ],
  "DocTopBar.tsx": [
    KEYS,
    COMPOSING,
    ["if (event.key === 'Enter') {\n", "if (event.key === 'Enter') {\n            if (commitFirst(event)) return;\n"],
    ["else if (event.key === 'Escape') {", "else if (escapes(event)) {"],
    // Rename left as it was keeps a title somebody else gave meanwhile.
    ["onRename?: (title: string) => void;", "onRename?: (title: string, from: string) => void;"],
    [
      "onDone: (next: string | null) => void }) {\n",
      "onDone: (next?: string, from?: string) => void }) {\n  /* As the field opened: the title may be another by the time it is left. */\n  const [from] = useState(title);\n",
    ],
    ["    onDone(save ? draft.trim() : null);\n", "    if (save && draft !== from) onDone(draft.trim(), from);\n    else onDone();\n"],
    ["onDone={(next) => {", "onDone={(next, from) => {"],
    ["if (next != null && next !== title) onRename?.(next);", "if (next !== undefined && from !== undefined) onRename?.(next, from);"],
  ],
  // The table's rows or columns change under a person who types in it: the keyboard goes along with its cell, and so does its Undo.
  // Tried on the first copy of Base in this repository (5bac31d6b5), where ALTO gives src/base as it is: not yet on Base as it is today.
  "DocTable.tsx": [
    [
`import { useState } from 'react';
`,
`import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import { gapKey } from 'alto-ui/gap';
import { carried } from 'alto-ui/lay';
import { acted, cellGap, cellIn, fillCell, tableOf, type CellGap, type TableIds } from 'alto-ui/tables';
`,
    ],
    [
`  const run = (action: DocTableAction, index: number) => setRows(applyDocTableAction(rows, action, index));
`,
`  const run = (action: DocTableAction, index: number) => setTable(acted(table, (cells) => applyDocTableAction(cells, action, index)));
  /* A menu is its row's or column's, whatever its number is now. It closes with the one somebody else took out. */
  if (menu !== null && !now.rows.includes(menu) && !now.columns.includes(menu)) setMenu(null);

  /* Someone else put in, took out or moved a row or a column: the keyboard goes along with the cell it is in. Looked at before this draw. */
  const root = useRef<HTMLDivElement>(null);
  const drawn = useRef(now);
  const held = heldCell(root.current);
  const gap = useRef<CellGap>(undefined);
  /* A row or column of their own takes the first words typed after somebody took the one with the caret out, where it was. */
  const fillGap = (event: KeyboardEvent | ClipboardEvent) => {
    const does = gap.current && !readOnly && document.activeElement === root.current ? gapKey(event.nativeEvent) : undefined;
    if (!does) return;
    if (does === 'nothing') return event.preventDefault();
    const to = fillCell(table, gap.current!);
    gap.current = undefined;
    flushSync(() => setTable(to.table));
    const cell = cellAt(root.current, to);
    cell?.focus({ preventScroll: true });
    if (cell) window.getSelection()?.collapse(cell, 0);
  };
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = now;
    if (!held) return;
    const to = cellIn(was, now, held);
    const cell = to && cellAt(root.current, to);
    if (cell && cell === document.activeElement) return;
    /* Taken out itself: the cell in its place is another one, and nothing is typed into that unasked. The table has the keyboard until words come in. */
    if (!cell) {
      gap.current = cellGap(was, now, held);
      return root.current?.focus({ preventScroll: true });
    }
    cell.focus({ preventScroll: true });
    window.getSelection()?.collapse(cell.firstChild ?? cell, carried(held.words, cell.textContent ?? '', held.at));
  });
`,
    ],
    // A menu is kept by its row's or column's id: by number, Delete would take out whichever has that number by then.
    ["const id = `${axis}-${index}`;", "const id = (axis === 'row' ? now.rows : now.columns)[index]!;"],
    ['<tr key={r} className="os-doc-table-row">', '<tr key={now.rows[r]} className="os-doc-table-row">'],
    // Changing td to th when the first row goes would unmount the surviving cells and lose their typing history.
    ["const Cell = header && r === 0 ? 'th' : 'td';", "const heading = header && r === 0;"],
    [
      `<Cell key={c} scope={Cell === 'th' ? 'col' : undefined} className={cx('os-doc-table-cell', Cell === 'th' && 'is-header')}`,
      `<td key={now.columns[c]} role={heading ? 'columnheader' : undefined} className={cx('os-doc-table-cell', heading && 'is-header')}`,
    ],
    ["</Cell>", "</td>"],
    // Its ids are the file's (alto-ui/tables).
    [
`export interface DocTableProps {
`,
`export interface DocTableProps {
  /** Names it among the page's tables. */
  id: string;
`,
    ],
    ["  value?: string[][];\n", "  value?: string[][];\n  /** An id for each row and column, by which a cell keeps its element, and with it its Undo, wherever it goes. */\n  ids?: TableIds;\n"],
    ["Called with the whole grid after", "Called with the whole grid and its ids after"],
    ["onChange?: (rows: string[][]) => void;", "onChange?: (rows: string[][], ids: TableIds) => void;"],
    ["DocTable({ value, defaultValue", "DocTable({ id, value, ids, defaultValue"],
    [
`  const [raw, setRows] = useControlled(value, defaultValue, onChange);
  const rows = normalizeDocRows(raw);
`,
`  const [raw, setTable] = useControlled<{ rows: string[][]; ids?: TableIds }>(value && { rows: value, ids }, { rows: defaultValue }, (to) => onChange?.(to.rows, to.ids!));
  const table = tableOf(normalizeDocRows(raw.rows), raw.ids);
  const { rows, ids: now } = table;
`,
    ],
    ["setRows(rows.map((row, i)", "setTable({ ids: now, rows: rows.map((row, i)"],
    ["(j === c ? text : cell)) : row)));", "(j === c ? text : cell)) : row)) });"],
    ['<DocEditable className="os-doc-table-text"', '<DocEditable name={`$${id} ${now.rows[r]} ${now.columns[c]}`} className="os-doc-table-text"'],
    [
`<div className={cx('os-doc-table', readOnly && 'is-readonly', className)} onPointerLeave`,
`<div ref={root} tabIndex={-1} data-doc-table={id} className={cx('os-doc-table', readOnly && 'is-readonly', className)} onKeyDown={fillGap} onPaste={fillGap} onBlur={(event) => event.target === root.current && (gap.current = undefined)} onPointerLeave`,
    ],
    [
`/** The table block of a document: hairlines,`,
`const cellAt = (root: HTMLElement | null, { r, c }: { r: number; c: number }) => root?.querySelectorAll('tr')[r]?.querySelectorAll<HTMLElement>('.os-doc-table-text')[c];
/** The cell the keyboard is in, its words, and how many of them come before the caret. */
function heldCell(root: HTMLElement | null) {
  const cell = document.activeElement?.closest<HTMLElement>('.os-doc-table-text');
  const selection = window.getSelection();
  if (!root || !cell || !root.contains(cell) || !selection?.focusNode || !cell.contains(selection.focusNode)) return null;
  const row = cell.closest('tr')!;
  const before = document.createRange();
  before.selectNodeContents(cell);
  before.setEnd(selection.focusNode, selection.focusOffset);
  return { r: [...root.querySelectorAll('tr')].indexOf(row), c: [...row.querySelectorAll('.os-doc-table-text')].indexOf(cell), at: before.toString().length, words: cell.textContent ?? '' };
}

/** The table block of a document: hairlines,`,
    ],
  ],
  // What someone else writes in the words a person is in: their caret stays, and a word being composed isn't touched. Another
  // kind of block is another element: the keyboard goes along into it.
  "shared/docEditable.tsx": [
    [
`import { createElement, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent, type Ref } from 'react';
`,
`import { createElement, useLayoutEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type Ref } from 'react';
import { carriedSelection, lay } from 'alto-ui/lay';
import { ownUndo } from 'alto-ui/own-undo';
`,
    ],
    [
`  useLayoutEffect(() => {
    const el = ref.current;
    if (el && el.textContent !== value) el.textContent = value;
  }, [value]);
`,
`  /* What the element shows: \`value\`, but for a word being composed, when what someone else writes waits. */
  const shown = useRef(value);
  const composing = useRef(false);
  /* Undo in it, once the person has been in it. */
  const undo = useRef<ReturnType<typeof ownUndo<HTMLElement>>>(undefined);
  /* Goes up to show \`value\` again though it is the same. */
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
`,
    ],
    ["return createElement(as, {", "return createElement(now, {"],
    [
`  label?: string;
`,
`  label?: string;
  /** Names it among the page's fields, so its Undo goes on in the element drawn in its place. */
  name?: string;
`,
    ],
    ["readOnly, label, className,", "readOnly, label, name, className,"],
    ["    'aria-placeholder': placeholder,\n", "    'aria-placeholder': placeholder,\n    'data-name': name,\n"],
    ["onInput: (event: { currentTarget: HTMLElement }) => {", "onInput: (event: { currentTarget: HTMLElement; nativeEvent: InputEvent }) => {"],
    ["const text = el.textContent ?? '';", "const text = wordsIn(el);"],
    [
`      onChange?.(text);
    },
`,
`      const words = shown.current === value ? text : lay(shown.current, text, value, true).text;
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
`,
    ],
    [
`    ref: (el: HTMLElement | null) => {
      ref.current = el;
`,
`    ref: (el: HTMLElement | null) => {
      if (!el) held.current = ref.current && document.activeElement === ref.current ? caretIn(ref.current) : null;
      ref.current = el;
      if (el) undo.current?.move(el);
`,
    ],
    [
`    onFocus,
    onBlur,
`,
`    onFocus: (event: FocusEvent<HTMLElement>) => {
      undo.current = ownUndo(event.currentTarget, WORDS);
      onFocus?.(event);
    },
    onBlur,
`,
    ],
    [
`/** A plain-text \`contentEditable\` element`,
`/** Puts a text into an element. */
function putWords(el: HTMLElement, text: string) {
  el.textContent = text;
  if (el.tagName === 'PRE' && text.endsWith('\\n')) el.append(document.createElement('br'));
}

/** How Undo reads and writes the words (alto-ui/own-undo). */
const WORDS = {
  read: wordsIn,
  caret: (el: HTMLElement) => caretIn(el)?.[1] ?? wordsIn(el).length,
  editable: (el: HTMLElement) => el.isContentEditable,
  again: (el: HTMLElement) => (el.dataset.name ? document.querySelector<HTMLElement>(\`[data-name="\${el.dataset.name}"]\`) : null),
  write(el: HTMLElement, text: string, caret: number) {
    putWords(el, text);
    window.getSelection()?.collapse(el.firstChild ?? el, el.firstChild ? caret : 0);
    el.scrollIntoView({ block: 'nearest' });
  },
};

/** An element's text. In code, Enter inserts a <br> (Chromium) or a newline (WebKit), and one more at the end holds the caret on the last line: that one isn't part of the text. */
export function wordsIn(el: HTMLElement): string {
  if (el.tagName !== 'PRE') return el.textContent ?? '';
  return ((el.childElementCount ? el.innerText : el.textContent) ?? '').replace(/\\n$/, '');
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

/** A plain-text \`contentEditable\` element`,
    ],
  ],
};

const [path] = process.argv.slice(2).filter((arg) => arg !== "--over");
const base = path && resolve(path);
if (!base || !existsSync(join(base, "src/components/DocEditor.tsx"))) {
  console.error("base: node apps/docs/base.mjs <a checkout of Base> [--over]");
  process.exit(1);
}
const from = join(base, "src/components");
const app = import.meta.dirname;
const to = join(app, "src/base");

const MARK = /(?<=Made by apps\/docs\/base\.mjs: )\w+/;
/** What the files of src/base are, in 12 characters, but for the mark itself. */
function markOf() {
  const hash = createHash("sha256");
  for (const file of readdirSync(to, { recursive: true }).map((name) => name.replaceAll("\\", "/")).filter((name) => /\.\w+$/.test(name)).sort()) hash.update(`${file}\0${readFileSync(join(to, file), "utf8").replace(MARK, "")}\0`);
  return hash.digest("hex").slice(0, 12);
}
if (existsSync(join(to, "base.css")) && !process.argv.includes("--over") && MARK.exec(readFileSync(join(to, "base.css"), "utf8"))?.[0] !== markOf()) {
  console.error("base: src/base was changed by hand since it was made, and a new copy would lose that. See that each change is in ALTO or src/styles.css too (git log -p apps/docs/src/base), then run this with --over.");
  process.exit(1);
}

// The parts and what they import, by path under src/components.
const files = new Map();
function take(file) {
  if (files.has(file)) return;
  const source = readFileSync(join(from, file), "utf8");
  files.set(file, source);
  for (const [, path] of source.matchAll(/from '(\.[^']+)'/g)) {
    const target = relative(from, resolve(from, dirname(file), path));
    take([".tsx", ".ts"].map((ext) => target + ext).find((name) => existsSync(join(from, name))) ?? target);
  }
}
PARTS.forEach(take);

for (const [file, changes] of Object.entries(ALTO)) {
  let source = files.get(file);
  for (const [was, now] of changes) {
    const found = source?.split(was) ?? [];
    if (found.length !== 2) {
      console.error(`base: ${file} has this ${Math.max(0, found.length - 1)} times, not once, so Docs' change to it (ALTO in base.mjs) can't go in:\n${was}`);
      process.exit(1);
    }
    source = found.join(now);
  }
  files.set(file, source);
}

const own = readdirSync(join(app, "src")).filter((name) => name.endsWith(".tsx")).map((name) => readFileSync(join(app, "src", name), "utf8"));
const sources = [...[...files].filter(([file]) => file !== "Icon.tsx").map(([, source]) => source), ...own].join("\n");

// Icon.tsx: Base's, with its ICONS map cut down to the names the sources hold as strings.
const icon = files.get("Icon.tsx");
const map = icon.slice(icon.indexOf("const ICONS = {"), icon.indexOf("} satisfies"));
const named = new Set([...sources.matchAll(/['"]([a-z0-9-]+)['"]/g)].map(([, name]) => name));
const glyphs = [...map.matchAll(/(?:'([a-z0-9-]+)'|\b([a-z0-9]+)): (\w+Icon)\b/g)].map(([, quoted, bare, glyph]) => [quoted ?? bare, glyph]).filter(([name]) => named.has(name));
files.set(
  "Icon.tsx",
  `import { createElement, type CSSProperties } from 'react';
import type { IconSvgElement } from '@hugeicons/react';
import { ${glyphs.map(([, glyph]) => glyph).join(", ")} } from '@hugeicons/core-free-icons';
import { cx } from './shared/cx';

/* The glyphs Docs' parts name, by Hugeicons name. apps/docs/base.mjs picks them from Base's map. */
const ICONS = {
${glyphs.map(([name, glyph]) => `  '${name}': ${glyph},`).join("\n")}
${icon.slice(icon.indexOf("} satisfies"))}`,
);

// base.css: a rule stays when every os- class its selector names is one the sources use ('os-btn-' there, built up
// with a variant, is every class that starts so). A rule on no class is Alto's reset for all of them.
const classes = new Set(sources.match(/\bos-[a-z0-9-]+/g));
const prefixes = [...classes].filter((name) => name.endsWith("-"));
const used = (name) => classes.has(name) || prefixes.some((prefix) => name.startsWith(prefix));
const stays = (selector) => {
  const names = selector.match(/\.os-[a-z0-9-]+/g);
  return names ? names.every((name) => used(name.slice(1))) : selector.includes('[class^="os-"]');
};

/** A stylesheet's statements at its top level: [what comes before the block, the block's inside]. */
function statements(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < css.length; i++) {
    if (css[i] === "{" && depth++ === 0) open = i;
    else if (css[i] === "}" && --depth === 0) {
      out.push([css.slice(start, open).trim(), css.slice(open + 1, i).trim()]);
      start = i + 1;
    }
  }
  return out;
}

const rules = [];
const keyframes = [];
for (const [prelude, body] of statements(readFileSync(join(base, "src/styles/appos.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))) {
  if (prelude.startsWith("@keyframes")) keyframes.push([prelude, body]);
  else if (prelude.startsWith("@")) {
    const inner = statements(body).filter(([selector]) => stays(selector));
    if (inner.length) rules.push(`${prelude} { ${inner.map(([selector, block]) => `${selector} { ${block} }`).join(" ")} }`);
  } else if (stays(prelude)) rules.push(`${prelude} { ${body} }`);
}
const kept = rules.join("\n");
const moves = keyframes.filter(([prelude]) => new RegExp(`\\b${prelude.split(/\s+/)[1]}\\b`).test(kept)).map(([prelude, body]) => `${prelude} { ${body.replace(/\s+/g, " ")} }`);
const tokens = readFileSync(join(base, "src/styles/tokens.css"), "utf8").split("\n").filter((line) => /^\s*--(os|font-os)-/.test(line));

const copies = copiedSources(files);
rmSync(to, { recursive: true, force: true });
for (const [file, source] of copies) {
  mkdirSync(dirname(join(to, file)), { recursive: true });
  writeFileSync(join(to, file), source);
}
writeFileSync(
  join(to, "base.css"),
  `/* Base's Alto look, for the parts in this folder: its tokens, then its rules. Made by apps/docs/base.mjs: 0 */
:root {
${tokens.join("\n")}
}
${kept}
${moves.join("\n")}
`,
);
const css = readFileSync(join(to, "base.css"), "utf8");
writeFileSync(join(to, "base.css"), css.replace(MARK, markOf()));
console.log(`base: ${files.size} files, ${glyphs.length} glyphs, ${rules.length} rules, in ${relative(process.cwd(), to)}`);
