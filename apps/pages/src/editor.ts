// The page's blocks as one editable element, run by Lexical (lexical.dev): typing, the selection, Enter and Backspace,
// lists, marks, paste and the keyboards of every platform are its own. This file is what is between it and the file:
//
//   - The file keeps blocks by id, their words as inline Markdown (backend/src/doc.ts). Lexical keeps a tree of nodes.
//     Each block is one node of it, a row: a paragraph, a heading, a quote, code, a rule, or an item of a list (which
//     Lexical nests, where a block is set in). After each change the rows are read back as blocks and what differs is
//     handed on as an Edit, by block id, so what someone else changed meanwhile stays.
//   - What the file says is drawn into the tree (set): in place where only words changed, else all of it.
//   - What changes whole blocks (a kind, a move, a duplicate, what the "/" menu picks) is done on the blocks and drawn
//     again: one rule for a block, whatever made it.
//   - Undo is this person's own changes, block by block, not Lexical's history of whole states, which would take back
//     what others wrote since.
//
// Each row's element is marked (#dress) with the block's id and kind, which styles.css draws by and main.tsx finds
// blocks by.
import { $createCodeNode, $isCodeNode, CodeNode } from "@lexical/code";
import { $createHorizontalRuleNode, $isHorizontalRuleNode, HorizontalRuleNode } from "@lexical/extension";
import { $createLinkNode, $isLinkNode, $toggleLink, LinkNode } from "@lexical/link";
import { $createListItemNode, $createListNode, $isListItemNode, $isListNode, ListItemNode, ListNode, registerList } from "@lexical/list";
import { BOLD_ITALIC_STAR, BOLD_STAR, CHECK_LIST, CODE, HEADING, HIGHLIGHT, INLINE_CODE, ITALIC_STAR, ORDERED_LIST, QUOTE, registerMarkdownShortcuts, STRIKETHROUGH, UNORDERED_LIST, type ElementTransformer } from "@lexical/markdown";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, HeadingNode, QuoteNode, registerRichText } from "@lexical/rich-text";
import { $patchStyleText } from "@lexical/selection";
import { composing } from "alto-ui/keys";
import { stretch } from "alto-ui/rebase";
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  createEditor,
  DecoratorNode,
  ElementNode,
  FORMAT_TEXT_COMMAND,
  INDENT_CONTENT_COMMAND,
  mergeRegister,
  OUTDENT_CONTENT_COMMAND,
  PASTE_COMMAND,
  REDO_COMMAND,
  SKIP_SCROLL_INTO_VIEW_TAG,
  UNDO_COMMAND,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type PointType,
  type SerializedElementNode,
  type SerializedLexicalNode,
  type TextFormatType,
} from "lexical";
import { apply, CODES, diff, LISTS, lookOf, MAX, same, sameLook, SOLIDS, type Block, type Edit, type Kind, type Look, type Page } from "../backend/src/doc";
import { fromText, toHtml, toText, type Loose } from "./clip";
import { BIT, colorOf, fromMarkdown, length, linkAt, linkOf, pageOf, plain, slice, tidy, toMarkdown, type Color, type Mark, type Run } from "./inline";

/** A place in the page: how far into a block's text. */
export type Pos = { id: string; at: number };
export type Sel = { anchor: Pos; focus: Pos };
/** A "/" being typed after: where it is, and what was typed since. */
export type Slash = { id: string; from: number; query: string };
/** What is selected, for the controls: the marks all of it has, its link, its color and the color it stands on if all of it has one, and its blocks' kind if they share one. */
/** `whole`: it is blocks picked whole, not a stretch of the text. */
export type Chosen = { collapsed: boolean; marks: number; href?: string; color?: Color; bg?: Color; kind?: Kind; ids: string[]; whole?: true };

/** The line a page with no blocks shows, so there is somewhere to type. It is kept with the first edit. */
const START: Block = { id: "start", kind: "text", text: "" };
/** An update that draws what the file says: nothing of it is this person's to send or to undo. */
const REMOTE = "pages-remote";
/** An update that takes back a change, or makes it again: it is sent, and not remembered as a change of its own. */
const UNDOING = "pages-undo";

/** Our marks, as Lexical names them. */
const FORMATS: [Mark, TextFormatType][] = [
  ["bold", "bold"],
  ["italic", "italic"],
  ["underline", "underline"],
  ["strike", "strikethrough"],
  ["code", "code"],
  ["highlight", "highlight"],
];

/** The kinds drawn whole over their rows, with text of their own making: a table's rows, a sandbox's files. */
type Drawn = "table" | "sandbox";
/**
 * A table's or a sandbox's row in Lexical's tree: one node with no caret in it, as a rule is, that holds the block's
 * text (a table's rows, doc.ts's tableText; a sandbox's files, its sandboxText). Its element is only the room the
 * block takes: main.tsx draws the table or the sandbox over it, and says how high it is.
 */
class TableNode extends DecoratorNode<null> {
  __kind: Drawn;
  __text: string;
  static getType() {
    return "pages-drawn";
  }
  static clone(node: TableNode) {
    return new TableNode(node.__kind, node.__text, node.__key);
  }
  static importJSON(json: SerializedLexicalNode & { kind?: string; text?: string }) {
    return new TableNode(json.kind === "sandbox" ? "sandbox" : "table", typeof json.text === "string" ? json.text : "");
  }
  constructor(kind: Drawn = "table", text = "", key?: NodeKey) {
    super(key);
    this.__kind = kind;
    this.__text = text;
  }
  exportJSON() {
    return { ...super.exportJSON(), kind: this.__kind, text: this.__text };
  }
  getKind(): Drawn {
    return this.getLatest().__kind;
  }
  getText(): string {
    return this.getLatest().__text;
  }
  setText(text: string) {
    this.getWritable().__text = text;
  }
  createDOM() {
    return document.createElement("div");
  }
  updateDOM() {
    return false;
  }
  isInline() {
    return false;
  }
  getTextContent() {
    return "\n";
  }
  decorate() {
    return null;
  }
}
const $isTableNode = (node: LexicalNode | null | undefined): node is TableNode => node instanceof TableNode;

/**
 * A callout's row: words with their marks, as a quote's are. Enter at its end goes on in a paragraph under it, and
 * Backspace at its start makes it a paragraph, as a quote does both.
 */
class CalloutNode extends ElementNode {
  /** Its look: its ground's color, its words' and its icon, each if it has one. */
  __look: Look;
  static getType() {
    return "pages-callout";
  }
  static clone(node: CalloutNode) {
    return new CalloutNode(node.__look, node.__key);
  }
  static importJSON(json: SerializedElementNode & { color?: string; ink?: string; icon?: string }) {
    return new CalloutNode({ color: colorOf(json.color), ink: colorOf(json.ink), icon: json.icon }).updateFromJSON(json);
  }
  constructor(look: Look = {}, key?: NodeKey) {
    super(key);
    this.__look = lookOf(look);
  }
  exportJSON() {
    return { ...super.exportJSON(), ...this.__look };
  }
  getLook(): Look {
    return this.getLatest().__look;
  }
  setLook(look: Look) {
    this.getWritable().__look = lookOf(look);
  }
  createDOM() {
    return document.createElement("div");
  }
  updateDOM() {
    return false;
  }
  insertNewAfter(_: unknown, restoreSelection?: boolean) {
    const line = $createParagraphNode();
    this.insertAfter(line, restoreSelection);
    return line;
  }
  collapseAtStart() {
    const line = $createParagraphNode();
    line.append(...this.getChildren());
    this.replace(line);
    return true;
  }
  canMergeWhenEmpty() {
    return true;
  }
}
const $isCalloutNode = (node: LexicalNode | null | undefined): node is CalloutNode => node instanceof CalloutNode;

/** A color as a text node's style has it: the page's own variable of its name (styles.css), so it follows light and dark. */
const TINT = { color: (name: Color) => `var(--tx-${name})`, bg: (name: Color) => `var(--bg-${name})` };
/** The color, or the ground, every one of these runs has. */
const shared = (runs: Run[], which: "color" | "bg"): Color | undefined => (runs.length && runs.every((run) => run[which] === runs[0]![which]) ? runs[0]![which] : undefined);

/**
 * What a link to a page carries besides its address. Lexical draws an address it doesn't know as a blank one, so the
 * element says where it goes in its `rel`: the styles find a page's link by it, and so does a press.
 */
const linked = (href: string) => (pageOf(href) ? { rel: href } : undefined);

const parsed = new WeakMap<object, Run[]>();
function runsOf(b: Loose): Run[] {
  let runs = parsed.get(b);
  if (!runs) parsed.set(b, (runs = b.kind === "divider" ? [] : CODES.includes(b.kind) || SOLIDS.includes(b.kind) ? tidy([{ text: b.text, marks: 0 }]) : fromMarkdown(b.text)));
  return runs;
}
const len = (b: Block) => length(runsOf(b));
/** Whether a block's text is words that take marks and links: not code, and not a rule or a table. */
const worded = (b: Block) => !CODES.includes(b.kind) && !SOLIDS.includes(b.kind);
/** The language Lexical's code node has when it is math: how the two kinds of code are told apart in its tree. */
const MATH = "math";
const loose = (kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number } & Look = {}): Loose => ({
  kind,
  text: kind === "divider" ? "" : CODES.includes(kind) || SOLIDS.includes(kind) ? plain(runs) : toMarkdown(runs),
  ...(kind === "todo" && more.checked && { checked: true as const }),
  ...(LISTS.includes(kind) && more.indent ? { indent: Math.min(more.indent, MAX.indent) } : {}),
  ...(kind === "callout" && more.color && { color: more.color }),
  ...(kind === "callout" && more.ink && { ink: more.ink }),
  ...(kind === "callout" && more.icon && { icon: more.icon }),
});
const made = (id: string, kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number } & Look = {}): Block => ({ id, ...loose(kind, runs, more) });
const withRuns = (b: Block, runs: Run[]): Block => made(b.id, b.kind, runs, b);
const retype = (b: Block, kind: Kind): Block => (b.kind === kind ? b : made(b.id, kind, runsOf(b), b));
const caret = (id: string, at: number): Sel => ({ anchor: { id, at }, focus: { id, at } });
const samePos = (a: Pos, b: Pos) => a.id === b.id && a.at === b.at;

/** The blocks with an edit made in them. */
function edited(blocks: Block[], edit: Edit): Block[] {
  const page = { title: "", icon: "", cover: "", coverMotion: false, pinned: false, parent: "", details: false, tags: [], created: 0, author: "", blocks: Object.fromEntries(blocks.map((b) => [b.id, b])), order: blocks.map((b) => b.id) };
  apply(page, edit);
  return page.order.map((id) => page.blocks[id]!);
}

// Blocks as Lexical's nodes, and back

/** Runs as the nodes a row holds: text with its marks, a link around what it links, a break for each line's end. */
function $inline(runs: Run[]): LexicalNode[] {
  const out: LexicalNode[] = [];
  let link: LinkNode | undefined;
  for (const run of tidy(runs)) {
    if (!run.href) link = undefined;
    else if (link?.getURL() !== run.href) out.push((link = $createLinkNode(run.href, linked(run.href))));
    const into = link;
    const add = (node: LexicalNode) => void (into ? into.append(node) : out.push(node));
    run.text.split("\n").forEach((line, i) => {
      if (i) add($createLineBreakNode());
      if (!line) return;
      const text = $createTextNode(line);
      for (const [mark, format] of FORMATS) if (run.marks & BIT[mark]) text.toggleFormat(format);
      if (run.color || run.bg) text.setStyle([run.color && `color: ${TINT.color(run.color)}`, run.bg && `background-color: ${TINT.bg(run.bg)}`].filter(Boolean).join("; "));
      add(text);
    });
  }
  return out;
}

/** The words of a row as runs. A list set in under a row is rows of its own, and no words of this one. */
function $runs(row: ElementNode): Run[] {
  const runs: Run[] = [];
  const walk = (el: ElementNode, href?: string) => {
    for (const child of el.getChildren()) {
      if ($isTextNode(child)) {
        let marks = 0;
        for (const [mark, format] of FORMATS) if (child.hasFormat(format)) marks |= BIT[mark];
        const style = child.getStyle();
        const color = colorOf(/(?:^|;)\s*color:\s*var\(--tx-(\w+)\)/.exec(style)?.[1]);
        const bg = colorOf(/background-color:\s*var\(--bg-(\w+)\)/.exec(style)?.[1]);
        runs.push({ text: child.getTextContent(), marks, ...(href && { href }), ...(color && { color }), ...(bg && { bg }) });
      } else if ($isLineBreakNode(child)) runs.push({ text: "\n", marks: 0, ...(href && { href }) });
      else if ($isLinkNode(child)) walk(child, linkOf(child.getURL()) ?? href);
      else if ($isElementNode(child) && !$isListNode(child)) walk(child, href);
    }
  };
  walk(row);
  return tidy(runs);
}

/** A row's text and line breaks, in order: what a place in it is counted in. */
function $leaves(row: ElementNode): LexicalNode[] {
  const out: LexicalNode[] = [];
  const walk = (el: ElementNode) => {
    for (const child of el.getChildren()) {
      if ($isTextNode(child) || $isLineBreakNode(child)) out.push(child);
      else if ($isElementNode(child) && !$isListNode(child)) walk(child);
    }
  };
  walk(row);
  return out;
}
const size = (leaf: LexicalNode) => ($isTextNode(leaf) ? leaf.getTextContentSize() : 1);

/** The page's rows, in order: each the node that is a block, and the block it holds. */
function $rows(): { key: NodeKey; block: Loose }[] {
  const rows: { key: NodeKey; block: Loose }[] = [];
  const list = (node: ListNode, depth: number) => {
    const type = node.getListType();
    const kind: Kind = type === "number" ? "number" : type === "check" ? "todo" : "bullet";
    for (const item of node.getChildren()) {
      if (!$isListItemNode(item)) continue;
      const inner = item.getChildren().filter($isListNode);
      // An item that holds only a list is how Lexical sets rows in: no row of its own.
      if (!inner.length || item.getChildrenSize() > inner.length) rows.push({ key: item.getKey(), block: loose(kind, $runs(item), { checked: !!item.getChecked(), indent: depth }) });
      for (const under of inner) list(under, depth + 1);
    }
  };
  for (const node of $getRoot().getChildren()) {
    const key = node.getKey();
    if ($isListNode(node)) list(node, 0);
    else if ($isHorizontalRuleNode(node)) rows.push({ key, block: loose("divider", []) });
    else if ($isTableNode(node)) rows.push({ key, block: loose(node.getKind(), [{ text: node.getText(), marks: 0 }]) });
    else if ($isCodeNode(node)) rows.push({ key, block: loose(node.getLanguage() === MATH ? "math" : "code", [{ text: node.getTextContent(), marks: 0 }]) });
    else if ($isHeadingNode(node)) rows.push({ key, block: loose(node.getTag() === "h1" ? "h1" : node.getTag() === "h2" ? "h2" : "h3", $runs(node)) });
    else if ($isQuoteNode(node)) rows.push({ key, block: loose("quote", $runs(node)) });
    else if ($isCalloutNode(node)) rows.push({ key, block: loose("callout", $runs(node), node.getLook()) });
    else if ($isElementNode(node)) rows.push({ key, block: loose("text", $runs(node)) });
  }
  return rows;
}

/**
 * Blocks as the nodes that go in the page, in order. Rows of a list that follow each other are one list, and a row
 * set in is in a list inside it. `made` hears which node each block became.
 */
function $nodes<B extends Loose>(blocks: B[], made: (node: LexicalNode, block: B) => void = () => {}): LexicalNode[] {
  const out: LexicalNode[] = [];
  /** The lists that are open, the outermost first. */
  let lists: ListNode[] = [];
  for (const b of blocks) {
    if (!LISTS.includes(b.kind)) {
      lists = [];
      const node = b.kind === "divider" ? $createHorizontalRuleNode() : b.kind === "table" || b.kind === "sandbox" ? new TableNode(b.kind, b.text) : (b.kind === "math" ? $createCodeNode(MATH) : b.kind === "code" ? $createCodeNode() : b.kind === "callout" ? new CalloutNode(b) : b.kind === "quote" ? $createQuoteNode() : b.kind === "text" ? $createParagraphNode() : $createHeadingNode(b.kind as "h1" | "h2" | "h3")).append(...$inline(runsOf(b)));
      out.push(node);
      made(node, b);
      continue;
    }
    const type = b.kind === "number" ? "number" : b.kind === "todo" ? "check" : "bullet";
    // A row is at most one step further in than the list before it reaches.
    const depth = Math.min(b.indent ?? 0, lists.length);
    lists.length = Math.min(lists.length, depth + 1);
    if (lists[depth]?.getListType() !== type) {
      lists.length = depth;
      const fresh = $createListNode(type);
      if (depth) lists[depth - 1]!.append($createListItemNode().append(fresh));
      else out.push(fresh);
      lists[depth] = fresh;
    }
    const item = $createListItemNode(type === "check" ? !!b.checked : undefined).append(...$inline(runsOf(b)));
    lists[depth]!.append(item);
    made(item, b);
  }
  return out;
}

/** Three dashes and a space make a rule, with the line to go on typing under it. */
const RULE: ElementTransformer = {
  dependencies: [HorizontalRuleNode],
  export: (node) => ($isHorizontalRuleNode(node) ? "---" : null),
  regExp: /^(---|\*\*\*|___)\s?$/,
  replace: (parent, _children, _match, isImport) => {
    const rule = $createHorizontalRuleNode();
    if (isImport || parent.getNextSibling()) parent.replace(rule);
    else parent.insertBefore(rule);
    rule.selectNext();
  },
  type: "element",
};

type Step = { before: Block[]; after: Block[]; was?: Sel; now?: Sel; group?: string; at: number; /** What it changed beside the blocks: the page's title, icon, tags and so on, as they were and as they became. */ page?: { before: Edit; after: Edit } };

export interface EditorOptions {
  /** An id for a new block. */
  id(): string;
  /** The person changed the page: what changed. */
  onChange(edit: Edit): void;
  /** What is selected, or the "/" being typed after, changed. */
  onSelect(): void;
  /** A key, before the editor acts on it. True: it is taken. */
  onKey(e: KeyboardEvent): boolean;
  /** The caret left the first block upward. */
  onTop(): void;
  /** A link was pressed to be opened. */
  onOpen(href: string): void;
  /** ⌘K: a link is asked for. */
  onLink(): void;
}

export class Editor {
  blocks: Block[] = [START];
  slash: Slash | undefined;
  /** The blocks picked whole, in the page's order: by a band dragged over them (main.tsx), or ⌘A while some are. */
  picks: string[] = [];
  readonly #root: HTMLElement;
  readonly #opts: EditorOptions;
  readonly #editor: LexicalEditor;
  /** The block each row is, by the row's key, and each block's row. */
  #ids = new Map<NodeKey, string>();
  #keys = new Map<string, NodeKey>();
  /**
   * The file's block each of the editor's was drawn from, while this person hasn't changed it. Lexical writes a block
   * its own way (a row set in two steps under one that isn't, some other spelling of a mark): the file's is still the
   * same block.
   */
  #from = new Map<string, Block>();
  /** The one block shown is START, which the file doesn't have yet. */
  #phantom = true;
  #editable = true;
  /** The file's blocks that came while a word was being composed. */
  #waiting: Block[] | undefined;
  /** The selection now, if it is in the page, and as it last was, for a control that took the focus. */
  #at: Sel | undefined;
  #last: Sel | undefined;
  /** The marks what is typed next takes, with nothing selected. */
  #marks = 0;
  #undo: Step[] = [];
  #redo: Step[] = [];
  readonly #off: () => void;

  constructor(root: HTMLElement, opts: EditorOptions) {
    this.#root = root;
    this.#opts = opts;
    const editor = (this.#editor = createEditor({
      namespace: "pages",
      nodes: [HeadingNode, QuoteNode, CalloutNode, ListNode, ListItemNode, LinkNode, CodeNode, HorizontalRuleNode, TableNode],
      // Underline and strike are classes on Lexical's spans; bold, italic and code are elements of their own.
      theme: { text: { underline: "u", strikethrough: "s", underlineStrikethrough: "u s" } },
      onError: (e) => console.error(e),
    }));
    const stop = new AbortController();
    const on = { signal: stop.signal };
    // Before Lexical's own, which are on the root too: a key the page takes never reaches them.
    root.addEventListener("keydown", (e) => this.#key(e), { ...on, capture: true });
    root.addEventListener("copy", (e) => this.#copy(e, false), { ...on, capture: true });
    root.addEventListener("cut", (e) => this.#copy(e, true), { ...on, capture: true });
    root.addEventListener("mousedown", (e) => this.#press(e), on);
    root.addEventListener("click", (e) => this.#click(e), on);
    root.addEventListener("dblclick", () => this.#twice(), on);
    root.addEventListener("compositionend", () => setTimeout(() => this.#waiting && this.set(this.#waiting)), on);
    this.#off = mergeRegister(
      registerRichText(editor),
      registerList(editor),
      registerMarkdownShortcuts(editor, [HEADING, QUOTE, CHECK_LIST, UNORDERED_LIST, ORDERED_LIST, RULE, CODE, INLINE_CODE, BOLD_ITALIC_STAR, BOLD_STAR, ITALIC_STAR, STRIKETHROUGH, HIGHLIGHT]),
      editor.registerCommand(PASTE_COMMAND, (e) => this.#paste(e), COMMAND_PRIORITY_HIGH),
      // Undo asked for some other way than its keys (a menu, a shake): the page's own, as the keys'.
      editor.registerCommand(UNDO_COMMAND, () => (this.undo(), true), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(REDO_COMMAND, () => (this.undo(true), true), COMMAND_PRIORITY_HIGH),
      editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => this.#updated(tags, dirtyElements.size > 0 || dirtyLeaves.size > 0)),
      () => stop.abort(),
    );
    editor.update(() => this.#build([START]), { tag: REMOTE, discrete: true });
    editor.setRootElement(root);
    // The first row has its element only now: it is dressed here, or an empty page's line would never say what it is for.
    this.#dress();
    this.editable(true);
  }

  destroy() {
    this.#off();
    this.#editor.setRootElement(null);
  }

  /** Whether the page can be changed here. A viewer's can't. Lexical leaves the root's own attribute to whoever owns the element. */
  editable(can: boolean) {
    if (this.#root.contentEditable !== String(can)) this.#root.contentEditable = String(can);
    if (can === this.#editable && this.#editor.isEditable() === can) return;
    this.#editable = can;
    this.#editor.setEditable(can);
  }

  #block(id: string): Block | undefined {
    return this.blocks.find((b) => b.id === id);
  }
  #index(id: string): number {
    return this.blocks.findIndex((b) => b.id === id);
  }
  /** A block's element. */
  el(id: string): HTMLElement | undefined {
    const key = this.#keys.get(id);
    return (key && this.#editor.getElementByKey(key)) || undefined;
  }

  // The file's blocks into the tree

  /** The whole tree made of these blocks. `given`: they are the file's own, to compare what it says next with. */
  #build(blocks: Block[], given = false) {
    this.#ids = new Map();
    if (given) this.#from = new Map(blocks.map((b) => [b.id, b]));
    $getRoot()
      .clear()
      .append(...$nodes(blocks, (node, b) => this.#ids.set(node.getKey(), b.id)));
    // The rows are new: a selection put in them right after finds them by these.
    this.#keys = new Map([...this.#ids].map(([key, id]) => [id, key]));
  }

  /** The file's blocks as they are now. What this person has selected stays where it is in the words. */
  set(blocks: Block[], force = false) {
    if (this.#editor.isComposing() && !force) return void (this.#waiting = blocks);
    this.#waiting = undefined;
    const phantom = !blocks.length;
    if (phantom && this.#phantom && !force) return;
    const next = phantom ? [START] : blocks;
    // What the editor has is what the file says, or was drawn from it and not changed since.
    const drawn = (b: Block, mine: Block | undefined) => !!mine && b.id === mine.id && (same(b, mine) || same(b, this.#from.get(mine.id)));
    if (!force && next.length === this.blocks.length && next.every((b, i) => drawn(b, this.blocks[i]))) return;
    const sel = document.activeElement === this.#root ? this.#at : undefined;
    const carried = sel && { anchor: this.#carry(sel.anchor, next), focus: this.#carry(sel.focus, next) };
    // Only words changed, each block where and what it was: those rows alone are drawn again.
    const inPlace = !force && next.length === this.blocks.length && next.every((b, i) => b.id === this.blocks[i]!.id && b.kind === this.blocks[i]!.kind && b.indent === this.blocks[i]!.indent && b.kind !== "divider");
    this.#phantom = phantom;
    this.#editor.update(
      () => {
        if (!inPlace) this.#build(next, true);
        else
          next.forEach((b, i) => {
            if (drawn(b, this.blocks[i])) return;
            const row = $getNodeByKey(this.#keys.get(b.id)!);
            if ($isTableNode(row)) {
              row.setText(b.text);
              this.#from.set(b.id, b);
            }
            if (!$isElementNode(row)) return;
            row.clear().append(...$inline(runsOf(b)));
            if ($isListItemNode(row) && b.kind === "todo") row.setChecked(!!b.checked);
            if ($isCalloutNode(row) && !sameLook(row.getLook(), b)) row.setLook(b);
            this.#from.set(b.id, b);
          });
        if (carried) this.#select(carried);
        else if (!inPlace) $setSelection(null);
      },
      { tag: [REMOTE, SKIP_SCROLL_INTO_VIEW_TAG], discrete: true },
    );
  }

  /** A place after the file changed the page: the same block, moved by what changed before it in its text. */
  #carry(pos: Pos, next: Block[]): Pos {
    const was = this.#block(pos.id);
    const now = next.find((b) => b.id === pos.id);
    if (!was || !now) {
      const near = next[Math.min(Math.max(this.#index(pos.id), 0), next.length - 1)] ?? next[0]!;
      return { id: near.id, at: 0 };
    }
    if (was.text === now.text) return pos;
    const d = stretch(plain(runsOf(was)), plain(runsOf(now)));
    return { id: pos.id, at: pos.at <= d.from ? pos.at : pos.at >= d.to ? pos.at + d.toB - d.to : d.toB };
  }

  // The tree back into blocks

  /** After every change Lexical made or was given: the rows read back, marked, and what this person changed handed on. */
  #updated(tags: Set<string>, changed: boolean) {
    const prev = this.blocks;
    this.#editor.getEditorState().read(() => {
      if (changed) {
        const rows = $rows();
        const kept = new Set(rows.flatMap((row) => this.#ids.get(row.key) ?? []));
        const ids = new Map<NodeKey, string>();
        this.blocks = rows.map((row, i) => {
          // A row Lexical made in another's place (a paragraph turned heading) is the same block: it keeps its id.
          const was = prev[i]?.id;
          const id = this.#ids.get(row.key) ?? (was && !kept.has(was) ? was : this.#opts.id());
          kept.add(id);
          ids.set(row.key, id);
          return { id, ...row.block };
        });
        this.#ids = ids;
        this.#keys = new Map([...ids].map(([key, id]) => [id, key]));
      }
      const s = $getSelection();
      const anchor = $isRangeSelection(s) ? this.#pos(s.anchor) : undefined;
      const focus = $isRangeSelection(s) ? this.#pos(s.focus) : undefined;
      this.#at = anchor && focus ? { anchor, focus } : undefined;
      this.#marks = $isRangeSelection(s) ? FORMATS.reduce((all, [mark, format]) => all | (s.hasFormat(format) ? BIT[mark] : 0), 0) : 0;
    });
    const was = this.#last;
    if (this.#at) this.#last = this.#at;
    if (changed) this.#dress();
    if (changed && !tags.has(REMOTE)) this.#mine(prev, was, tags.has(UNDOING));
    this.#slashed(prev);
    this.#opts.onSelect();
  }

  /** This person's change, from `prev` to what the blocks are now: remembered for Undo, and handed on as an Edit. */
  #mine(prev: Block[], was: Sel | undefined, undoing: boolean) {
    const next = this.blocks;
    const edit = diff(this.#phantom ? [] : prev, next);
    if (!Object.keys(edit).length) return;
    this.#phantom = false;
    for (const b of edit.put ?? []) this.#from.delete(b.id);
    if (!undoing) {
      // Typing in one block is one change until a second passes.
      const one = !edit.place && !edit.remove && edit.put?.length === 1 ? `type:${edit.put[0]!.id}` : undefined;
      const last = this.#undo.at(-1);
      const now = Date.now();
      if (one && last?.group === one && now - last.at < 1000) Object.assign(last, { after: next, now: this.#at, at: now });
      else this.#undo.push({ before: prev, after: next, was, now: this.#at, group: one, at: now });
      if (this.#undo.length > 200) this.#undo.shift();
      this.#redo = [];
    }
    this.#opts.onChange(edit);
  }

  /** Each row's element says which block it is and what kind, for the styles and for what finds blocks on the screen. */
  #dress() {
    /** The number the next numbered row gets, for each depth. */
    const counts: number[] = [];
    if (this.picks.some((id) => !this.#keys.has(id))) this.picks = this.picks.filter((id) => this.#keys.has(id));
    for (const b of this.blocks) {
      const depth = b.indent ?? 0;
      if (b.kind === "number") {
        counts[depth] = (counts[depth] ?? 0) + 1;
        counts.length = depth + 1;
      } else counts.length = LISTS.includes(b.kind) ? Math.min(counts.length, depth) : 0;
      const el = this.el(b.id);
      if (!el) continue;
      el.classList.add("blk");
      el.classList.toggle("is-chosen", this.picks.includes(b.id));
      const data = { id: b.id, kind: b.kind, color: b.color, ink: b.ink, indent: depth || undefined, checked: b.checked ? "" : undefined, empty: b.kind !== "divider" && !b.text ? "" : undefined, n: b.kind === "number" ? String(counts[depth]) : undefined };
      for (const [name, value] of Object.entries(data)) {
        if (value === undefined) delete el.dataset[name];
        else if (el.dataset[name] !== String(value)) el.dataset[name] = String(value);
      }
    }
  }

  /** The blocks as the person just made them, whole blocks at a time: drawn, and through #updated handed on. */
  #rebuild(next: Block[], sel?: Sel, tag?: string) {
    if (!next.length) {
      next = [made(this.#opts.id(), "text", [])];
      sel = caret(next[0]!.id, 0);
    }
    this.#editor.update(
      () => {
        this.#build(next);
        if (sel && this.#select(sel)) return;
        $setSelection(null);
      },
      { tag, discrete: true },
    );
    if (sel) this.#editor.focus();
  }

  // The selection

  /** The row a node is in. */
  #row(node: LexicalNode): LexicalNode | undefined {
    for (let n: LexicalNode | null = node; n; n = n.getParent()) if (this.#ids.has(n.getKey())) return n;
    return undefined;
  }

  /** A point of Lexical's selection as a place in a block. */
  #pos(point: PointType): Pos | undefined {
    const node = point.getNode();
    const row = this.#row(node);
    const id = row && this.#ids.get(row.getKey());
    if (!row || !id) return undefined;
    if (!$isElementNode(row)) return { id, at: 0 };
    // An element's point is before one of its children, or after its last.
    const before = point.type === "element" && $isElementNode(node) ? node.getChildAtIndex(point.offset) : null;
    let at = 0;
    let inside = false;
    for (const leaf of $leaves(row)) {
      if (point.type === "text") {
        if (leaf.is(node)) return { id, at: at + point.offset };
      } else if (before ? leaf.is(before) || before.isParentOf(leaf) : inside && !node.isParentOf(leaf)) break;
      else inside ||= node.is(row) || node.isParentOf(leaf);
      at += size(leaf);
    }
    return { id, at };
  }

  /** Puts a point of Lexical's selection at a place in a block. False: the block has no row that holds one. */
  #point(point: PointType, pos: Pos): boolean {
    const key = this.#keys.get(pos.id);
    const row = key ? $getNodeByKey(key) : null;
    if (!$isElementNode(row)) return false;
    const leaves = $leaves(row);
    let at = 0;
    for (const leaf of leaves) {
      const n = size(leaf);
      // At the end of what comes before, so typing goes on in it; before a break, on its line.
      if ($isTextNode(leaf) ? pos.at <= at + n : pos.at <= at) {
        if ($isTextNode(leaf)) point.set(leaf.getKey(), pos.at - at, "text");
        else point.set(leaf.getParentOrThrow().getKey(), leaf.getIndexWithinParent(), "element");
        return true;
      }
      at += n;
    }
    const last = leaves.at(-1);
    if ($isTextNode(last)) point.set(last.getKey(), last.getTextContentSize(), "text");
    else point.set(row.getKey(), leaves.length ? row.getChildren().filter((c) => !$isListNode(c)).length : 0, "element");
    return true;
  }

  /** Makes a selection Lexical's. False: one of its blocks holds no caret (a rule). */
  #select(sel: Sel): boolean {
    const range = $createRangeSelection();
    if (!this.#point(range.anchor, sel.anchor) || !this.#point(range.focus, sel.focus)) return false;
    $setSelection(range);
    return true;
  }

  /** The selection, or what it was before a control took the focus. */
  #sel(): Sel | undefined {
    const sel = this.#at ?? this.#last;
    return sel && this.#block(sel.anchor.id) && this.#block(sel.focus.id) ? sel : undefined;
  }

  /** A selection in the page's order. */
  #range(sel: Sel): { from: Pos; to: Pos; collapsed: boolean } {
    const i = this.#index(sel.anchor.id);
    const j = this.#index(sel.focus.id);
    const [from, to] = i > j || (i === j && sel.anchor.at > sel.focus.at) ? [sel.focus, sel.anchor] : [sel.anchor, sel.focus];
    return { from, to, collapsed: samePos(from, to) };
  }

  /** Each block a range touches, with the part of its text that is in it. */
  #parts({ from, to }: { from: Pos; to: Pos }): { b: Block; from: number; to: number }[] {
    const i = this.#index(from.id);
    const j = this.#index(to.id);
    return this.blocks.slice(i, j + 1).map((b, k) => ({ b, from: k ? 0 : from.at, to: i + k === j ? to.at : len(b) }));
  }

  /** Where the selection is on the screen: its box, or the caret's. */
  rect(): DOMRect | undefined {
    if (this.picks.length) {
      const boxes = this.picks.flatMap((id) => this.el(id)?.getBoundingClientRect() ?? []);
      const [left, top, right, bottom] = [Math.min(...boxes.map((b) => b.left)), Math.min(...boxes.map((b) => b.top)), Math.max(...boxes.map((b) => b.right)), Math.max(...boxes.map((b) => b.bottom))];
      return boxes.length ? new DOMRect(left, top, right - left, bottom - top) : undefined;
    }
    const s = getSelection();
    if (!s?.rangeCount || !this.#at || !this.#root.contains(s.focusNode)) return undefined;
    const range = s.getRangeAt(0);
    const box = range.getBoundingClientRect();
    if (box.width || box.height) return box;
    // A caret has no box in an empty line: the line's own, then.
    const [first] = range.getClientRects();
    const el = this.el(this.#at.focus.id);
    const line = el?.getBoundingClientRect();
    return first ?? (line && new DOMRect(line.left + parseFloat(getComputedStyle(el!).paddingLeft), line.top, 0, Math.min(line.height, 28)));
  }

  /** What the selection is made of, for the controls. */
  chosen(): Chosen | undefined {
    if (this.picks.length) {
      const picked = this.blocks.filter((b) => this.picks.includes(b.id));
      const runs = picked.flatMap((b) => (worded(b) ? runsOf(b) : []));
      const href = runs[0]?.href;
      return { collapsed: false, whole: true, marks: runs.length ? runs.reduce((all, run) => all & run.marks, ~0) : 0, href: runs.every((run) => run.href === href) ? href : undefined, kind: picked.every((b) => b.kind === picked[0]!.kind) ? picked[0]!.kind : undefined, ids: this.picks };
    }
    const sel = this.#sel();
    if (!sel) return undefined;
    const range = this.#range(sel);
    const parts = this.#parts(range);
    if (!parts.length) return undefined;
    const ids = parts.map((p) => p.b.id);
    const kind = parts.every((p) => p.b.kind === parts[0]!.b.kind) ? parts[0]!.b.kind : undefined;
    if (range.collapsed) {
      const b = parts[0]!.b;
      // The caret takes after the letter before it.
      const before = CODES.includes(b.kind) ? [] : slice(runsOf(b), Math.max(range.from.at - 1, 0), Math.max(range.from.at, 1));
      return { collapsed: true, marks: CODES.includes(b.kind) ? 0 : this.#marks, href: linkAt(runsOf(b), range.from.at)?.href, color: shared(before, "color"), bg: shared(before, "bg"), kind, ids };
    }
    const runs = parts.flatMap((p) => (CODES.includes(p.b.kind) ? [] : slice(runsOf(p.b), p.from, p.to)));
    const href = runs[0]?.href;
    return { collapsed: false, marks: runs.length ? runs.reduce((all, run) => all & run.marks, ~0) : 0, href: runs.every((run) => run.href === href) ? href : undefined, color: shared(runs, "color"), bg: shared(runs, "bg"), kind, ids };
  }

  /** An update on what is selected, or was before a control took the focus; the page has the focus after it. */
  #act(change: () => void) {
    const sel = this.#sel();
    if (!sel || !this.#editable) return;
    this.#editor.update(
      () => {
        if (!$isRangeSelection($getSelection()) && !this.#select(sel)) return;
        change();
      },
      { discrete: true },
    );
    this.#editor.focus();
  }

  // Changes

  get canUndo() {
    return this.#undo.length > 0;
  }
  get canRedo() {
    return this.#redo.length > 0;
  }

  /** Takes back this person's last change, or with `again` makes it once more: only the blocks it touched, as they were. */
  undo(again = false) {
    const step = (again ? this.#redo : this.#undo).pop();
    if (!step || !this.#editable) return;
    (again ? this.#undo : this.#redo).push(step);
    const change = again ? diff(step.before, step.after) : diff(step.after, step.before);
    if (Object.keys(change).length) {
      const next = edited(this.blocks, change);
      const sel = again ? step.now : step.was;
      this.#rebuild(next, sel && next.some((b) => b.id === sel.anchor.id) && next.some((b) => b.id === sel.focus.id) ? sel : undefined, UNDOING);
    }
    if (step.page) this.#opts.onChange(again ? step.page.after : step.page.before);
    this.#opts.onSelect();
  }

  /** A change to the words of every block that is picked whole. They stay picked. */
  #whole(change: (runs: Run[]) => Run[]) {
    if (!this.#editable) return;
    this.#rebuild(this.blocks.map((b) => (this.picks.includes(b.id) && worded(b) ? withRuns(b, change(runsOf(b))) : b)));
    this.#root.focus({ preventScroll: true });
  }

  /** Puts a mark on what is selected, or takes it off if all of it has it. With nothing selected, it is for what is typed next. */
  mark(mark: Mark) {
    if (this.picks.length) {
      const off = !!(this.chosen()!.marks & BIT[mark]);
      return this.#whole((runs) => runs.map((run) => ({ ...run, marks: off ? run.marks & ~BIT[mark] : run.marks | BIT[mark] })));
    }
    this.#act(() => this.#editor.dispatchCommand(FORMAT_TEXT_COMMAND, FORMATS.find(([m]) => m === mark)![1]));
  }

  /** Writes what is selected in a color (`color`), or on one (`bg`); with no name, takes that off. With nothing selected, it is for what is typed next. */
  color(which: "color" | "bg", name: Color | undefined) {
    if (this.picks.length) return this.#whole((runs) => runs.map(({ [which]: _, ...run }) => ({ ...run, ...(name && { [which]: name }) })));
    this.#act(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) $patchStyleText(s, { [which === "color" ? "color" : "background-color"]: name ? TINT[which](name) : null });
    });
  }

  /** Changes these callouts' look in what `change` names: their ground, their words' color, their icon. One named with nothing is the plain one again. */
  look(ids: string[], change: Look) {
    if (!this.#editable) return;
    const next = this.blocks.map((b) => (ids.includes(b.id) && b.kind === "callout" && !sameLook(b, { ...lookOf(b), ...change }) ? made(b.id, b.kind, runsOf(b), { ...b, ...change }) : b));
    if (next.some((b, i) => b !== this.blocks[i])) this.#rebuild(next, this.picks.length ? undefined : this.#sel());
  }

  /** Makes what is selected a link to `href`, or with none takes its link off. With nothing selected, it is the link the caret is in. */
  link(href: string | undefined) {
    if (this.picks.length) return this.#whole((runs) => runs.map(({ href: _, ...run }) => (href ? { ...run, href } : run)));
    this.#act(() => $toggleLink(href ?? null, href ? linked(href) : undefined));
  }

  /** Puts words that link somewhere where the caret is, or in place of what is selected: a link to a page, under its name. Not in code. */
  linkTo(href: string, words: string) {
    const b = this.#sel() && this.#block(this.#sel()!.focus.id);
    if (!b || !worded(b)) return;
    this.#act(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) s.insertNodes([$createLinkNode(href, linked(href)).append($createTextNode(words))]);
    });
  }

  /** Makes the blocks (those selected, unless named) a kind. `toggle`: back to text if they all are that already. */
  turn(kind: Kind, ids = this.chosen()?.ids ?? [], toggle = false) {
    if (!this.#editable || !ids.length || SOLIDS.includes(kind)) return;
    const to = toggle && ids.every((id) => this.#block(id)?.kind === kind) ? "text" : kind;
    // Blocks picked whole stay picked, with no caret.
    const whole = this.picks.length > 0;
    this.#rebuild(this.blocks.map((b) => (ids.includes(b.id) ? retype(b, to) : b)), whole ? undefined : (this.#sel() ?? caret(ids[0]!, 0)));
    if (whole) this.#root.focus({ preventScroll: true });
  }

  /** Ticks a to-do, or unticks it. */
  check(id: string) {
    const b = this.#block(id);
    const key = this.#keys.get(id);
    if (!b || !key || b.kind !== "todo" || !this.#editable) return;
    this.#editor.update(() => {
      const row = $getNodeByKey(key);
      if ($isListItemNode(row)) row.setChecked(!b.checked);
    });
  }

  /** Moves a block to after another, or with null to the top. */
  move(id: string, after: string | null) {
    const b = this.#block(id);
    if (!b || id === after || !this.#editable) return;
    const rest = this.blocks.filter((one) => one !== b);
    rest.splice(after === null ? 0 : rest.findIndex((one) => one.id === after) + 1, 0, b);
    if (rest.some((one, i) => one !== this.blocks[i])) this.#rebuild(rest);
  }

  /** Deletes these blocks. The caret goes to the end of the one before them. */
  remove(ids: string[]) {
    const i = this.blocks.findIndex((b) => ids.includes(b.id));
    if (i < 0 || !this.#editable) return;
    const rest = this.blocks.filter((b) => !ids.includes(b.id));
    const near = rest[Math.max(i - 1, 0)];
    this.choose([]);
    this.#rebuild(rest, near && !SOLIDS.includes(near.kind) ? caret(near.id, i ? len(near) : 0) : undefined);
  }

  /** A copy of each of these blocks, together under the last of them. Copies of blocks picked whole are what is picked then. */
  duplicate(ids: string[]) {
    const copies = this.blocks.filter((b) => ids.includes(b.id)).map((b) => ({ ...b, id: this.#opts.id() }));
    const last = copies.at(-1);
    if (!last || !this.#editable) return;
    const i = this.blocks.map((b) => ids.includes(b.id)).lastIndexOf(true);
    const whole = this.picks.length > 0;
    this.#rebuild([...this.blocks.slice(0, i + 1), ...copies, ...this.blocks.slice(i + 1)], whole || SOLIDS.includes(last.kind) ? undefined : caret(last.id, len(last)));
    if (whole) this.choose(copies.map((b) => b.id));
  }

  /** The caret at the page's start, or its end. At the end, a page that ends in a rule, a table or code gets a line to type on. */
  focus(end = false) {
    const last = this.blocks.at(-1)!;
    if (end && this.#editable && (SOLIDS.includes(last.kind) || CODES.includes(last.kind))) {
      const line = made(this.#opts.id(), "text", []);
      return this.#rebuild([...this.blocks, line], caret(line.id, 0));
    }
    this.#editor.update(() => void (end ? $getRoot().selectEnd() : $getRoot().selectStart()), { discrete: true });
    this.#editor.focus();
  }

  /** A new empty line at the top, with the caret in it: Enter in the title. */
  open() {
    const first = this.blocks[0]!;
    if (first.kind === "text" && !first.text) return this.focus();
    const line = made(this.#opts.id(), "text", []);
    this.#rebuild([line, ...this.blocks], caret(line.id, 0));
  }

  /** Everything on the page becomes these blocks, as one change of this person's, with the caret at the start. */
  fill(blocks: Loose[]) {
    if (!this.#editable || !blocks.length) return;
    const next = blocks.map((b) => ({ id: this.#opts.id(), ...b }));
    this.choose([]);
    this.#rebuild(next, SOLIDS.includes(next[0]!.kind) ? undefined : caret(next[0]!.id, 0));
  }

  /** The caret at the end of a block's words, with the keyboard in the page: a press on what is drawn over the block. */
  into(id: string) {
    const b = this.#block(id);
    if (!b || SOLIDS.includes(b.kind)) return;
    this.choose([]);
    this.#editor.update(() => void this.#select(caret(id, len(b))), { discrete: true });
    this.#editor.focus();
  }

  /**
   * A table's or a sandbox's text, set in its row as this person's change: what they type in what is drawn over it.
   * The row stays the row it was, so what draws it keeps its place and its focus.
   */
  write(id: string, text: string) {
    const key = this.#keys.get(id);
    if (!this.#editable || !key) return;
    this.#editor.update(
      () => {
        const row = $getNodeByKey(key);
        if ($isTableNode(row)) row.setText(text);
      },
      { discrete: true },
    );
  }

  /** The file's blocks as the page has them now: none while only the line to start on is shown. */
  get held(): Block[] {
    return this.#phantom ? [] : this.blocks;
  }

  /**
   * An edit made for this person, by their assistant: drawn and handed on as a change of their own is, and theirs to
   * undo in one step, with what it changes beside the blocks (`was`: the page before). What is selected is let go:
   * the keyboard may be somewhere else.
   */
  edit({ put, place, remove, ...page }: Edit, was: Page) {
    if (!this.#editable) return;
    const fields = Object.keys(page) as (keyof typeof page)[];
    const next = edited(this.held, { ...(put && { put }), ...(place && { place }), ...(remove && { remove }) });
    const drawn = next.length !== this.held.length || next.some((b, i) => !same(b, this.held[i]));
    if (!drawn && !fields.length) return;
    // A step of its own, whatever was typed in the second before it.
    const last = this.#undo.at(-1);
    if (last) last.group = undefined;
    if (drawn) {
      this.choose([]);
      this.#rebuild(next);
    }
    if (!fields.length) return;
    const step = { before: Object.fromEntries(fields.map((f) => [f, was[f]])), after: page };
    const drew = this.#undo.at(-1);
    if (drew && drew !== last) drew.page = step;
    else {
      this.#undo.push({ before: this.blocks, after: this.blocks, at: Date.now(), page: step });
      this.#redo = [];
    }
    this.#opts.onChange(page);
    this.#opts.onSelect();
  }

  // Whole blocks

  /**
   * Picks these blocks whole, and lets go of the rest. While any is picked there is no caret and nothing is typed: the
   * keys are about the blocks (#pickedKey), and a press in the text or beside it lets go of them.
   */
  choose(ids: string[]) {
    const next = this.#editable ? this.blocks.filter((b) => ids.includes(b.id)).map((b) => b.id) : [];
    if (next.length === this.picks.length && next.every((id, i) => id === this.picks[i])) return;
    for (const id of new Set([...this.picks, ...next])) this.el(id)?.classList.toggle("is-chosen", next.includes(id));
    this.picks = next;
    if (next.length) {
      // The keys come here, with no selection for them to type at.
      this.#editor.update(() => $setSelection(null), { discrete: true });
      this.#root.focus({ preventScroll: true });
      getSelection()?.removeAllRanges();
    }
    this.#opts.onSelect();
  }

  /** A key while blocks are picked. True: it was about them. */
  #pickedKey(e: KeyboardEvent): boolean {
    const ids = this.picks;
    if (e.key === "Escape") return this.choose([]), true;
    if (e.key === "Backspace" || e.key === "Delete") return this.remove(ids), true;
    if (e.key === "Enter" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      const up = e.key === "ArrowUp";
      const b = this.#block(up ? ids[0]! : ids.at(-1)!)!;
      this.choose([]);
      this.#editor.update(() => void this.#select(caret(b.id, up ? 0 : len(b))), { discrete: true });
      this.#editor.focus();
      return true;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a") return this.choose(this.blocks.map((b) => b.id)), true;
    // Nothing is typed over them; the keys that copy and cut go on to their own events.
    return !(e.metaKey || e.ctrlKey) && e.key.length === 1;
  }

  // The "/" menu

  /** Keeps `slash` in step: it starts as a "/" is typed after a space or at a line's start, and lasts while the caret is after it. */
  #slashed(prev: Block[]) {
    const at = this.#at && samePos(this.#at.anchor, this.#at.focus) ? this.#at.focus : undefined;
    const b = at && this.#block(at.id);
    const text = b && !CODES.includes(b.kind) ? plain(runsOf(b)) : undefined;
    const s = this.slash;
    if (s) {
      const query = at?.id === s.id && text ? text.slice(s.from + 1, at.at) : "";
      if (!at || at.id !== s.id || at.at <= s.from || text?.[s.from] !== "/" || /\s/.test(query) || query.length > 24) this.slash = undefined;
      else s.query = query;
    } else if (at && text && text[at.at - 1] === "/" && (at.at < 2 || /\s/.test(text[at.at - 2]!))) {
      // Typed just now: the block is one character longer than it was.
      const was = prev.find((one) => one.id === at.id);
      if (was !== b && plain(runsOf(was ?? START)).length === text.length - 1) this.slash = { id: at.id, from: at.at - 1, query: "" };
    }
  }

  /** Ends the "/" menu, leaving what was typed. */
  dismiss() {
    this.slash = undefined;
    this.#opts.onSelect();
  }

  /** The "/" and what was typed after it become a block of `kind`: this one if it holds nothing else, else a new one under it. With no kind they are only taken out. `text`: what the new block starts with, as plain words. Answers a rule's or a table's id, which is always a new block. */
  pick(kind?: Kind, text = ""): string | undefined {
    const s = this.slash;
    const i = s ? this.#index(s.id) : -1;
    if (!s || i < 0) return;
    this.slash = undefined;
    const blocks = [...this.blocks];
    const b = blocks[i]!;
    const runs = runsOf(b);
    const rest = [...slice(runs, 0, s.from), ...slice(runs, s.from + 1 + s.query.length)];
    // With no kind, what was picked is something the page does: only the "/" and what was typed after it go.
    if (!kind) {
      blocks[i] = withRuns(b, rest);
      return void this.#rebuild(blocks, caret(b.id, s.from));
    }
    const id = this.#opts.id();
    const first: Run[] = text ? [{ text, marks: 0 }] : [];
    if (SOLIDS.includes(kind)) {
      // A line to go on typing under it: the caret is there after a rule or a sandbox. A table takes the keyboard itself (main.tsx).
      const line = made(this.#opts.id(), "text", []);
      blocks.splice(i, 1, ...(length(rest) ? [withRuns(b, rest)] : []), made(id, kind, first), line);
      this.#rebuild(blocks, kind === "table" ? undefined : caret(line.id, 0));
      return id;
    }
    if (!length(rest)) {
      blocks[i] = made(b.id, kind, first, b);
      return void this.#rebuild(blocks, caret(b.id, 0));
    }
    blocks[i] = withRuns(b, rest);
    blocks.splice(i + 1, 0, made(id, kind, first, LISTS.includes(b.kind) ? b : {}));
    this.#rebuild(blocks, caret(id, 0));
  }

  // What the browser tells

  #key(e: KeyboardEvent) {
    if (composing(e)) return;
    const take = (act?: () => unknown) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      act?.();
    };
    if (this.#opts.onKey(e)) return take();
    // A word is still being finished (macOS): its keys are the browser's.
    if (this.#editor.isComposing()) return;
    if (!this.#editable) return;
    if (this.picks.length) return this.#pickedKey(e) ? take() : undefined;
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (mod && e.altKey && /^Digit[0-3]$/.test(e.code)) return take(() => this.turn((["text", "h1", "h2", "h3"] as const)[Number(e.code.slice(5))]!));
    if (mod && e.shiftKey && /^Digit[789]$/.test(e.code)) return take(() => this.turn(({ 7: "number", 8: "bullet", 9: "todo" } as const)[e.code.slice(5) as "7"]!, undefined, true));
    if (mod && !e.altKey) {
      if (key === "z") return take(() => this.undo(e.shiftKey));
      if (key === "y" && !e.shiftKey) return take(() => this.undo(true));
      if (key === "e" && !e.shiftKey) return take(() => this.mark("code"));
      if (key === "x" && e.shiftKey) return take(() => this.mark("strike"));
      if (key === "h" && e.shiftKey) return take(() => this.mark("highlight"));
      if (key === "k" && !e.shiftKey) return take(() => this.#opts.onLink());
      if (key === "enter") {
        const todo = this.chosen()?.ids.find((id) => this.#block(id)?.kind === "todo");
        if (todo) return take(() => this.check(todo));
      }
      return;
    }
    const at = this.#at;
    const b = at && this.#block(at.focus.id);
    if (!at || !b) return;
    if (key === "tab") {
      // In code it is two spaces, in a list it sets the row in. Anywhere else it is the keyboard's way out of the page.
      if (CODES.includes(b.kind)) return take(() => this.#editor.update(() => void $getSelection()?.insertText("  ")));
      if (LISTS.includes(b.kind)) return take(() => this.#editor.dispatchCommand(e.shiftKey ? OUTDENT_CONTENT_COMMAND : INDENT_CONTENT_COMMAND, undefined));
      return;
    }
    const first = samePos(at.anchor, at.focus) && !this.#index(b.id);
    if (key === "arrowup" && !e.shiftKey && first) {
      const line = this.rect();
      const top = this.el(b.id)?.getBoundingClientRect().top ?? 0;
      if (!line || line.top - top < line.height) take(() => this.#opts.onTop());
    }
    // Backspace at the very start of a page that starts with plain text goes up to the title.
    if (key === "backspace" && first && !at.focus.at && b.kind === "text") take(() => this.#opts.onTop());
  }

  /** An address pasted alone is a link, and lines of text pasted alone are read as Markdown. The rest is Lexical's. */
  #paste(e: ClipboardEvent | InputEvent | KeyboardEvent): boolean {
    const data = e instanceof ClipboardEvent ? e.clipboardData : null;
    const s = $getSelection();
    if (!data || !$isRangeSelection(s)) return false;
    const text = data.getData("text/plain").replace(/\r\n?/g, "\n");
    const href = /^https?:\/\/\S+$/.test(text.trim()) ? linkOf(text.trim()) : undefined;
    const row = this.#row(s.anchor.getNode());
    if ($isCodeNode(row)) return false;
    if (href) {
      e.preventDefault();
      if (s.isCollapsed()) s.insertNodes([$createLinkNode(href).append($createTextNode(text.trim()))]);
      else $toggleLink(href);
      return true;
    }
    if (data.types.some((type) => type !== "text/plain") || !text.includes("\n")) return false;
    const pasted = fromText(text);
    if (!pasted.length) return false;
    e.preventDefault();
    s.insertNodes($nodes(pasted));
    return true;
  }

  /** Blocks picked whole are what is copied, whole. What is selected in the text is Lexical's to copy. */
  #copy(e: ClipboardEvent, cutting: boolean) {
    if (!this.picks.length || !e.clipboardData) return;
    const ids = this.picks;
    const picked = this.blocks.filter((b) => ids.includes(b.id));
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData.setData("text/plain", toText(picked));
    e.clipboardData.setData("text/html", toHtml(picked));
    if (!cutting) return;
    this.choose([]);
    this.#rebuild(this.blocks.filter((b) => !ids.includes(b.id)));
  }

  /** A place in the page from one in its elements, as the browser gives a press. */
  #place(node: Node, offset: number): Pos | undefined {
    return this.#editor.read(() => {
      const found = $getNearestNodeFromDOMNode(node);
      const row = found && this.#row(found);
      const id = row && this.#ids.get(row.getKey());
      if (!found || !row || !id) return undefined;
      if (!$isTextNode(found)) return { id, at: 0 };
      let at = 0;
      for (const leaf of $isElementNode(row) ? $leaves(row) : []) {
        if (leaf.is(found)) return { id, at: at + Math.min(offset, size(leaf)) };
        at += size(leaf);
      }
      return { id, at };
    });
  }

  /** The word a place is in or beside, else the nearest one before it: what a double click past a line's end takes. */
  #word(pos: Pos): Sel | undefined {
    const b = this.#block(pos.id);
    let found: RegExpExecArray | undefined;
    for (const word of b ? plain(runsOf(b)).matchAll(/[\p{L}\p{N}_'’-]+/gu) : []) {
      if (word.index > pos.at && found) break;
      found = word;
      if (word.index + word[0].length >= pos.at) break;
    }
    return found && { anchor: { id: pos.id, at: found.index }, focus: { id: pos.id, at: found.index + found[0].length } };
  }

  /** A double click the browser answered with a caret alone, beside a word. */
  #twice() {
    const at = this.#at;
    const word = at && samePos(at.anchor, at.focus) ? this.#word(at.focus) : undefined;
    if (word) this.#editor.update(() => void this.#select(word));
  }

  /**
   * A press beside the column, at a point of the window: the caret goes to the text nearest to it. A second press
   * takes the word there, a third the block.
   */
  press(x: number, y: number, count: number) {
    this.choose([]);
    const box = this.#root.getBoundingClientRect();
    const [px, py] = [Math.min(Math.max(x, box.left + 1), box.right - 1), Math.min(Math.max(y, box.top + 1), box.bottom - 1)];
    const at = document.caretPositionFromPoint?.(px, py);
    const range = at ? undefined : document.caretRangeFromPoint?.(px, py);
    const node = at?.offsetNode ?? range?.startContainer;
    const pos = node && this.#root.contains(node) ? this.#place(node, at?.offset ?? range!.startOffset) : undefined;
    const b = pos && this.#block(pos.id);
    if (!pos || !b) return;
    if (SOLIDS.includes(b.kind)) return this.choose([b.id]);
    const all: Sel = { anchor: { id: pos.id, at: 0 }, focus: { id: pos.id, at: len(b) } };
    const sel = count >= 3 ? all : ((count === 2 && this.#word(pos)) || caret(pos.id, pos.at));
    this.#editor.update(() => void this.#select(sel), { discrete: true });
    this.#editor.focus();
  }

  /** A press on a to-do's box ticks it, and one on a rule picks it. Any press lets go of the blocks picked whole. */
  #press(e: MouseEvent) {
    this.choose([]);
    const el = (e.target as HTMLElement).closest<HTMLElement>(".blk");
    const b = el?.dataset.id ? this.#block(el.dataset.id) : undefined;
    if (!el || !b || e.button) return;
    if (SOLIDS.includes(b.kind)) {
      e.preventDefault();
      this.choose([b.id]);
    } else if (b.kind === "todo" && this.#editable) {
      const box = el.getBoundingClientRect();
      const start = box.left + parseFloat(getComputedStyle(el).paddingLeft);
      if (e.clientX >= start || e.clientX < start - 28) return;
      e.preventDefault();
      // The box is a little smaller while the button is down (the styles), as a checkbox is.
      el.dataset.pressing = "";
      addEventListener("mouseup", () => delete this.el(b.id)?.dataset.pressing, { once: true });
      this.check(b.id);
    }
  }

  /** A link opens for a viewer's press, and with ⌘ for who can write, whose press puts the caret. It never takes the page away. */
  #click(e: MouseEvent) {
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    // A link to a page says where it goes in its rel (linked, above).
    const href = linkOf(link.getAttribute("rel") ?? "") ?? linkOf(link.getAttribute("href") ?? "");
    if (href && (!this.#editable || e.metaKey || e.ctrlKey)) this.#opts.onOpen(href);
  }
}
