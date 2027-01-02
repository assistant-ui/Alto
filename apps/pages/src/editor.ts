// The page's blocks as one editable element, run by Lexical (lexical.dev): typing, the selection, Enter and Backspace,
// lists, marks, paste and the keyboards of every platform are its own. This file is what is between it and the file:
//
//   - The file keeps blocks by id, their words as inline Markdown (shared/doc.ts). Lexical keeps a tree of nodes.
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
import { TABLE } from "alto-ui/file-rules";
import { isName } from "alto-ui/kit/sign-menu";
import { $createCodeNode, $isCodeNode, CodeNode } from "@lexical/code";
import { $createHorizontalRuleNode, $isHorizontalRuleNode, HorizontalRuleNode } from "@lexical/extension";
import { $createLinkNode, $isLinkNode, $toggleLink, LinkNode } from "@lexical/link";
import { $createListItemNode, $createListNode, $isListItemNode, $isListNode, ListItemNode, ListNode, registerList } from "@lexical/list";
import { BOLD_ITALIC_STAR, BOLD_STAR, CHECK_LIST, CODE, HEADING, HIGHLIGHT, INLINE_CODE, ITALIC_STAR, ORDERED_LIST, QUOTE, registerMarkdownShortcuts, STRIKETHROUGH, UNORDERED_LIST, type ElementTransformer } from "@lexical/markdown";
import { $createHeadingNode, $createQuoteNode, $isHeadingNode, $isQuoteNode, HeadingNode, QuoteNode, registerRichText } from "@lexical/rich-text";
import { $patchStyleText } from "@lexical/selection";
import { lastAnswer } from "alto-ui/last-answer";
import { composing, escapes, shortcutKey } from "alto-ui/keys";
import { type Gap, gapAfter, gapIndex, gapKey, gapOf, placeStep } from "alto-ui/gap";
import { moveId, type SawMove } from "alto-ui/as-seen";
import { carryCaret, MoveHistory, type MoveStep, type Placement } from "alto-ui/lay-blocks";
import {
  $addUpdateTag,
  $createLineBreakNode,
  $createParagraphNode,
  $createRangeSelection,
  $createRangeSelectionFromDom,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $hasUpdateTag,
  $isDecoratorNode,
  $isElementNode,
  $isParagraphNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  $setCompositionKey,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  CONTROLLED_TEXT_INSERTION_COMMAND,
  createEditor,
  DecoratorNode,
  DELETE_CHARACTER_COMMAND,
  DELETE_LINE_COMMAND,
  DELETE_WORD_COMMAND,
  DROP_COMMAND,
  ElementNode,
  FORMAT_TEXT_COMMAND,
  HISTORY_PUSH_TAG,
  INDENT_CONTENT_COMMAND,
  INSERT_PARAGRAPH_COMMAND,
  isBlockDomNode,
  mergeRegister,
  OUTDENT_CONTENT_COMMAND,
  PASTE_COMMAND,
  REDO_COMMAND,
  RootNode,
  SELECTION_INSERT_CLIPBOARD_NODES_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SCROLL_INTO_VIEW_TAG,
  UNDO_COMMAND,
  type BaseSelection,
  type DOMConversionMap,
  type EditorState,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type PointType,
  type SerializedElementNode,
  type SerializedLexicalNode,
  type TextFormatType,
} from "lexical";
import { withoutBom } from "../../shared/bom";
import { apply, block, BLOCKS, boxGuesses, CODES, diff, emptyPage, filesFrom, lineBreaks, LISTS, lookOf, MAX, newBoxId, numbered, readEdit, same, sameLook, SOLIDS, startOf, tableApart, tableText, tagsAfter, withIds, type Block, type Edit, type Kind, type Look, type Page, type PageLook } from "../shared/doc";
import { caretBox, offsetOf, placeAt, wordsOf } from "./words";
import { firstNumbers, fromText, isMarkdownPaste, MEDIA_LINE, toHtml, toPlain, toText, type Loose } from "./clip";
import { BIT, colorOf, dateOf, fromMarkdown, inAlto, isTag, length, linkAt, linkOf, newLinkOf, pageOf, plain, slice, tidy, toMarkdown, type Color, type Mark, type Run } from "../shared/inline";

/** A place in the page: how far into a block's text. */
export type Pos = { id: string; at: number };
type Sel = { anchor: Pos; focus: Pos };
/** A place for what is pasted, in the blocks it is counted in: from `from` in block `i` to `to` in block `j` (#spot). */
type Spot = { blocks: Block[]; i: number; j: number; from: number; to: number };
/** A "/" or an "@" being typed after: where it is, and what was typed since. */
export type Slash = { sign: "/" | "@"; id: string; from: number; query: string };
/** Whether what was typed after it can still be a name in its menu: a person's or a page's has spaces in it. */
export const naming = (sign: Slash["sign"], query: string) => (sign === "/" ? !/\s/.test(query) && query.length <= 24 : isName(query));
/** What is selected, for the controls: the marks all of it has, its link, its color and the color it stands on if all of it has one, and its blocks' kind if they share one. */
/** `whole`: it is blocks picked whole, not a stretch of the text. */
export type Chosen = { collapsed: boolean; marks: number; href?: string; color?: Color; bg?: Color; kind?: Kind; ids: string[]; whole?: true };

/** The line a page with no blocks shows, so there is somewhere to type. It is kept with the first edit. */
const START: Block = { id: "start", kind: "text", text: "" };
/** An update that draws what the file says: nothing of it is this person's to send or to undo. */
const REMOTE = "pages-remote";
/** An update that takes back a change, or makes it again: it is sent, and not remembered as a change of its own. */
const UNDOING = "pages-undo";
/** Only this update can use the selection noted by #paragraph, even if Lexical discards it without a draw. */
const PARAGRAPH = "pages-paragraph";

/** Our marks, as Lexical names them. */
const FORMATS: [Mark, TextFormatType][] = [
  ["bold", "bold"],
  ["italic", "italic"],
  ["underline", "underline"],
  ["strike", "strikethrough"],
  ["code", "code"],
  ["highlight", "highlight"],
];

/** The kinds drawn whole over their rows, with text of their own making: a table's rows, a sandbox's files, the page an app shows, a grid's components, an example's code, what a file is. */
const DRAWN = ["table", "sandbox", "app", "grid", "example", "media"] as const;
type Drawn = (typeof DRAWN)[number];
const isDrawn = (kind: unknown): kind is Drawn => DRAWN.some((k) => k === kind);

/** The clipboard's elements aren't drawn, so innerText would lose the breaks. */
function cellText(cell: HTMLTableCellElement) {
  let text = "";
  const line = () => {
    if (text && !/\n *$/.test(text)) text += "\n";
  };
  const read = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.textContent!.replace(/\s+/g, " ");
    else if (node.nodeName === "BR") text += "\n";
    else if (node instanceof HTMLElement && !node.matches("style,script")) {
      const block = isBlockDomNode(node);
      if (block) line();
      node.childNodes.forEach(read);
      if (block) line();
    }
  };
  cell.childNodes.forEach(read);
  return text.replace(/ +/g, " ").replace(/ *\n */g, "\n").trim();
}

/** Struck words as Markdown is drawn (<del>), and as old pages have them. Of the elements for it, Lexical reads only <s>. */
const struck = () => ({ conversion: () => ({ node: null, forChild: (child: LexicalNode) => ($isTextNode(child) && !child.hasFormat("strikethrough") ? child.toggleFormat("strikethrough") : child) }) });

/**
 * An item that starts with a checkbox is a to-do. Lexical takes it for one by GitHub's classes or by this attribute, and the
 * Markdown app, for one, has neither. It gives a list one type, so a list of both kinds is cut where the kind changes:
 * the rest goes into a list after it, which Lexical reads next, and that one is cut the same way.
 */
function markTodos(list: HTMLElement) {
  const boxOf = (li: Element) => li.querySelector(":scope > input[type=checkbox]:first-child, :scope > p:first-child > input[type=checkbox]:first-child");
  // A box after words, as in "Tick [box] to agree", is no to-do's.
  const isTodo = (li: Element) => !!boxOf(li) && !boxOf(li)!.previousSibling?.textContent?.trim();
  const items = [...list.children];
  const todo = !!items[0] && isTodo(items[0]);
  const other = items.findIndex((li) => li.localName === "li" && isTodo(li) !== todo);
  if (other > 0) {
    const rest = list.cloneNode(false) as HTMLElement;
    rest.append(...items.slice(other));
    list.after(rest);
    // GitHub's class makes each item a to-do, so the list of the others goes without it.
    (todo ? rest : list).classList.remove("contains-task-list");
  }
  if (todo) for (const li of list.children) li.setAttribute("aria-checked", String(!!boxOf(li)?.hasAttribute("checked")));
  return null;
}

/** A paste of that. Firefox takes no data as it makes one. */
const pasteOf = (clipboardData: DataTransfer) => Object.defineProperty(new ClipboardEvent("paste", { cancelable: true }), "clipboardData", { value: clipboardData });
/** A paste of plain text. */
const pasteOfText = (text: string) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  return pasteOf(clipboardData);
};

/** What a row's depth and its mark go by in markRows' HTML. No page knows the name, so nothing that is pasted has it. */
const ROW = `data-row-${crypto.randomUUID()}`;
/**
 * The HTML of a paste or a drop with the rows of a list marked that Word and Outlook copy as paragraphs: their style says how deep
 * one is. Lexical puts the copy's stylesheet on each element before it reads any, and with that the browser drops what only Word
 * knows. Undefined where there are none, or they are marked.
 */
function markRows(html: string): string | undefined {
  if (!html.includes("mso-list") || html.includes(ROW)) return undefined;
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const el of page.querySelectorAll('p[style*="mso-list"], span[style*="mso-list"]')) {
    const style = el.getAttribute("style")!;
    const depth = /mso-list:[^;]*\blevel(\d)/.exec(style)?.[1];
    if (el.localName === "span") el.toggleAttribute(ROW, /mso-list:\s*ignore/i.test(style));
    else if (depth) el.setAttribute(ROW, depth);
  }
  return page.querySelector(`p[${ROW}]`) ? page.documentElement.outerHTML : undefined;
}

/**
 * A row of a list as Word and Outlook copy it (markRows): a paragraph with its dot or its number written before its words. One
 * with any other mark ("Step 1:") stays a paragraph, and keeps it.
 */
function wordRow(p: HTMLElement) {
  const depth = Number(p.getAttribute(ROW) ?? 0);
  const mark = depth ? p.querySelector(`span[${ROW}]`) : undefined;
  if (!mark) return null;
  const said = mark.textContent.trim();
  const counts = /^\(?(?:[\da-z]+\.)*(?:\d+|[a-z]+[.)])[.)]?$/i.test(said);
  if (!counts && [...said].length > 1) return null;
  mark.remove();
  const list = () => $createListNode(counts ? "number" : "bullet", Number(/\d+(?=\W*$)/.exec(said)?.[0] ?? 1));
  const after = (words: LexicalNode[]) => {
    let row = $createListItemNode().append(...words);
    for (let d = 1; d < depth; d++) row = $createListItemNode().append(list().append(row));
    return [row];
  };
  return { priority: 1 as const, conversion: () => ({ node: list(), after }) };
}

/** Gives a table's heading a block of its own for Lexical, which knows <td> as one but not <th> ("TaskOwner"). */
function apartHeading(th: HTMLElement) {
  const line = document.createElement("div");
  line.append(...th.childNodes);
  th.append(line);
  return null;
}

/**
 * A break that only ends a line, as browsers draw one before a block, is none of its words. By itself between two blocks it
 * is an empty line (Google Docs). The one Chrome adds to its copy of a whole paragraph (a triple click) is nothing at all.
 */
function endsLine(br: HTMLElement) {
  const added = br.className === "Apple-interchange-newline";
  const stands = (beside: Node | null) => !!beside && isBlockDomNode(beside);
  if (!added && (!stands(br.nextSibling) || br.closest("pre"))) return null;
  return { priority: 1 as const, conversion: () => ({ node: !added && stands(br.previousSibling) ? $createParagraphNode() : null }) };
}

/** An HTML table as a table block; one with too many rows or columns has no text (#pasted). One that only lays out a page is Lexical's, which reads its words. */
function readTable(table: HTMLTableElement) {
  if (table.parentElement?.closest("table") || table.querySelector(":is(td, th) :is(h1, h2, h3, h4, h5, h6, ul, ol, dl, img, table)")) return null;
  // The caption becomes a line above it, with its marks and links. Lexical goes by place through what was pasted, and is at the table's: with nothing put there, the line and then the table are what it reads next.
  if (table.caption) {
    const line = document.createElement("div");
    line.append(...table.caption.childNodes);
    table.caption.remove();
    table.before("", line);
    return { node: null, after: () => [] };
  }
  const all = [...table.rows];
  if (all.length > TABLE.rows) return all.some((tr) => tr.cells.length > 1) ? { node: new TableNode("table") } : null;
  const rows = all.map((): string[] => []);
  /** The columns a cell starts in: a last one that is only covered ("colspan=100") is none. */
  let wide = 0;
  for (const [i, row] of rows.entries())
    for (const cell of all[i]!.cells) {
      let col = 0;
      while (row[col] !== undefined) col++;
      if (col >= TABLE.columns) return { node: new TableNode("table") };
      wide = Math.max(wide, col + 1);
      // What a merged cell covers is empty. A rowSpan of 0 goes to the end.
      for (const under of rows.slice(i, cell.rowSpan ? i + cell.rowSpan : undefined)) for (let c = col; c < Math.min(col + cell.colSpan, TABLE.columns); c++) under[c] ??= "";
      row[col] = cellText(cell);
    }
  if (wide < 2) return null;
  return { node: new TableNode("table", tableText(rows.map((row) => Array.from({ length: wide }, (_, c) => row[c] ?? "")))) };
}

/**
 * Code with empty lines as VS Code copies it: a <div> a line and a bare <br> for an empty one, in a monospace
 * `white-space: pre` <div>. Lexical's own reading adds a line break for each run of those <br>s, so the lines are read here.
 * The copy of a file that ends with a line break ends with an empty line: one final line break is dropped.
 */
function readCodeLines(div: HTMLDivElement) {
  const { fontFamily, whiteSpace } = div.style;
  const lines = [...div.childNodes];
  if (!/monospace/i.test(fontFamily) || !whiteSpace.startsWith("pre")) return null;
  if (!lines.some((line) => line.nodeName === "BR") || !lines.every((line) => line.nodeName === "BR" || (line instanceof HTMLDivElement && [...line.children].every((c) => c.nodeName === "SPAN")))) return null;
  const text = lines.map((line) => (line.nodeName === "BR" ? "" : line.textContent)).join("\n").replace(/\n$/, "");
  return { priority: 2 as const, conversion: () => ({ node: $createCodeNode(), after: () => $inline([{ text, marks: 0 }]) }) };
}

/** The page's rows as they are drawn, in order, ones the browser put there too. */
const rowsIn = (el: HTMLElement): HTMLElement[] =>
  ([...el.children] as HTMLElement[]).flatMap((row) => {
    const list = row.matches("ul, ol") ? row : row.querySelector<HTMLElement>(":scope > :is(ul, ol)");
    return list ? rowsIn(list) : [row];
  });

/** Whether a copy, a cut or a drag is being written to the clipboard. */
let copying = false;

type DrawnIds = Pick<Block, "ids" | "boxIds" | "guessedBoxIds">;
const drawnIds = (kind: Drawn, text: string, given: DrawnIds): DrawnIds => {
  const { ids, boxIds } = withIds({ id: "", kind, text, ids: given.ids, boxIds: given.boxIds });
  return { ids, boxIds, ...(boxIds && boxGuesses(boxIds, given)) };
};

/**
 * A table's or a sandbox's row in Lexical's tree: one node with no caret in it, as a rule is, that holds the block's
 * text (a table's rows, doc.ts's tableText; a sandbox's files, its sandboxText). Its element is only the room the
 * block takes: main.tsx draws the table or the sandbox over it, and says how high it is.
 */
class TableNode extends DecoratorNode<null> {
  __kind: Drawn;
  __text: string;
  /** A table or grid has ids from the start, also pasted without. */
  __ids: DrawnIds;
  static getType() {
    return "pages-drawn";
  }
  static importDOM(): DOMConversionMap<any> {
    return {
      div: readCodeLines,
      table: () => ({ conversion: readTable }),
      img: (img: HTMLImageElement) => (isInline(img) ? { conversion: () => ({ node: new TableNode("media", img.src) }) } : null),
    };
  }
  static clone(node: TableNode) {
    return new TableNode(node.__kind, node.__text, node.__ids, node.__key);
  }
  static importJSON(json: SerializedLexicalNode & { kind?: string; text?: string } & DrawnIds) {
    return new TableNode(isDrawn(json.kind) ? json.kind : "table", typeof json.text === "string" ? json.text : "", json);
  }
  constructor(kind: Drawn = "table", text = "", ids: DrawnIds = {}, key?: NodeKey) {
    super(key);
    this.__kind = kind;
    this.__text = text;
    this.__ids = drawnIds(kind, text, ids);
  }
  exportJSON() {
    return { ...super.exportJSON(), kind: this.__kind, text: this.__text, ...this.__ids };
  }
  getKind(): Drawn {
    return this.getLatest().__kind;
  }
  getText(): string {
    return this.getLatest().__text;
  }
  getIds(): DrawnIds {
    return this.getLatest().__ids;
  }
  /** `ids`: for the rows and columns or boxes in `text`. */
  setText(text: string, ids: DrawnIds = {}) {
    const node = this.getWritable();
    node.__text = text;
    node.__ids = drawnIds(node.__kind, text, ids);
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
  /** Its text in a copy for other apps, as exportDOM. Lexical reads this at each edit too: it says a line then, and reads no table. */
  getTextContent() {
    if (!copying) return "\n";
    // Lexical starts a line for a row of words after it, but not for this one.
    return (this.getPreviousSibling() ? "\n" : "") + toPlain([{ kind: this.getKind(), text: this.getText() }]);
  }
  exportDOM() {
    const element = document.createElement("div");
    element.innerHTML = toHtml([{ kind: this.getKind(), text: this.getText() }]);
    return { element };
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
 * What a link to a page, a person or a day carries besides its address. Lexical draws an address it doesn't know as a blank one, so the
 * element says where it goes in its `rel`: the styles find such a link by it, and so does a press.
 */
const linked = (href: string) => (pageOf(href) || isTag(href) ? { rel: href } : inAlto(href) ? { rel: `alto:${inAlto(href)}` } : undefined);

const parsed = new WeakMap<object, Run[]>();
function runsOf(b: Loose): Run[] {
  let runs = parsed.get(b);
  if (!runs) parsed.set(b, (runs = b.kind === "divider" ? [] : CODES.includes(b.kind) || SOLIDS.includes(b.kind) ? tidy([{ text: b.text, marks: 0 }]) : fromMarkdown(b.text)));
  return runs;
}
const len = (b: Block) => length(runsOf(b));
/** Whether a block's text is words that take marks and links: not code, and not a rule or a table. */
const worded = (b: { kind: Kind }) => !CODES.includes(b.kind) && !SOLIDS.includes(b.kind);
/** Whether blocks read from text hold nothing: no words, and no table, rule, picture or code. Nothing is replaced by them. Blocks copied whole in a page are what was copied, empty ones too. */
const nothing = (blocks: Loose[]) => blocks.every((b) => worded(b) && !b.text);
/** The language Lexical's code node has when it is math: how the two kinds of code are told apart in its tree. */
const MATH = "math";
const loose = (kind: Kind, words: Run[] | string, more: { checked?: boolean; indent?: number; start?: number } & DrawnIds & Look = {}): Loose => ({
  kind,
  text: kind === "divider" ? "" : typeof words === "string" ? words : CODES.includes(kind) || SOLIDS.includes(kind) ? plain(words) : toMarkdown(words),
  ...(kind === "table" && more.ids && { ids: more.ids }),
  ...(kind === "grid" && more.boxIds && { boxIds: more.boxIds }),
  ...(kind === "grid" && more.guessedBoxIds && { guessedBoxIds: more.guessedBoxIds }),
  ...(kind === "todo" && more.checked && { checked: true as const }),
  ...(LISTS.includes(kind) && more.indent ? { indent: Math.min(more.indent, MAX.indent) } : {}),
  ...(kind === "number" && startOf(more.start) !== undefined && { start: more.start }),
  ...(kind === "callout" && more.color && { color: more.color }),
  ...(kind === "callout" && more.ink && { ink: more.ink }),
  ...(kind === "callout" && more.icon && { icon: more.icon }),
});
const made = (id: string, kind: Kind, runs: Run[], more: { checked?: boolean; indent?: number; start?: number } & Look = {}): Block => ({ id, ...loose(kind, runs, more) });
const withRuns = (b: Block, runs: Run[]): Block => made(b.id, b.kind, runs, b);
const retype = (b: Block, kind: Kind): Block => (b.kind === kind ? b : made(b.id, kind, runsOf(b), b));
const caret = (id: string, at: number): Sel => ({ anchor: { id, at }, focus: { id, at } });
const samePos = (a: Pos, b: Pos) => a.id === b.id && a.at === b.at;

/** Blocks picked whole, as a copy or a cut carries them beside their Markdown and HTML, which can't say all of what a block is. */
const COPIED = "application/x-alto-pages";
/** Beside it, the id of what this device noted of the files copied (noteFiles in media.tsx). Not which they are: any site can write a clipboard. */
const COPIED_FILES = "application/x-alto-pages-files";
/** The blocks such a copy holds. None in any other, and in one the file wouldn't keep. */
function copied(data: DataTransfer): Loose[] | undefined {
  try {
    return (JSON.parse(data.getData(COPIED)) as object[]).map((b) => block({ ...b, id: "new" }));
  } catch {
    return undefined;
  }
}

/** Only infer moves when the change came without a list of the blocks it moved. */
function changes(before: Block[], after: Block[], moving: { id: string }[] | undefined): Edit {
  return diff(before, after, moving && new Set(moving.map((b) => b.id)));
}

/** The blocks with an edit made in them. */
function edited(blocks: Block[], edit: Edit): Block[] {
  const page = { ...emptyPage(), blocks: Object.fromEntries(blocks.map((b) => [b.id, b])), order: blocks.map((b) => b.id) };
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

/** The words of a row, or of these nodes, as runs. A list set in under a row is rows of its own, and no words of this one. In what is pasted, a link can be around whole blocks. `read` takes the nodes the words are in. */
function $runs(row: ElementNode | LexicalNode[], readLink = linkOf, read: LexicalNode[] = []): Run[] {
  const runs: Run[] = [];
  let around: LexicalNode | null | undefined = Array.isArray(row) ? row[0]?.getParent() : row;
  while (around && !$isLinkNode(around)) around = around.getParent();
  const walk = (nodes: LexicalNode[], href?: string) => {
    for (const child of nodes) {
      read.push(child);
      if ($isTextNode(child)) {
        let marks = 0;
        for (const [mark, format] of FORMATS) if (child.hasFormat(format)) marks |= BIT[mark];
        const style = child.getStyle();
        const color = colorOf(/(?:^|;)\s*color:\s*var\(--tx-(\w+)\)/.exec(style)?.[1]);
        const bg = colorOf(/background-color:\s*var\(--bg-(\w+)\)/.exec(style)?.[1]);
        runs.push({ text: child.getTextContent(), marks, ...(href && { href }), ...(color && { color }), ...(bg && { bg }) });
      } else if ($isLineBreakNode(child)) runs.push({ text: "\n", marks: 0, ...(href && { href }) });
      else if ($isLinkNode(child)) walk(child.getChildren(), readLink(child.getURL()) ?? href);
      else if ($isElementNode(child) && !$isListNode(child)) walk(child.getChildren(), href);
    }
  };
  walk(Array.isArray(row) ? row : row.getChildren(), around ? readLink(around.getURL()) : undefined);
  return tidy(runs);
}

/** Each row's words as the file keeps them, and the nodes they were read from. */
const written = new WeakMap<ElementNode, { text: string; nodes: LexicalNode[] }>();
/**
 * A row's words as the file keeps them. Every row is read at each key, and all but one say what they did. Lexical changes no
 * node of a state it has drawn (`drawn`), it puts another in its place: a row whose nodes are still those isn't read again.
 */
function $words(row: ElementNode, drawn: EditorState): string {
  const was = written.get(row);
  if (was?.nodes.every((node) => $getNodeByKey(node.getKey()) === node)) return was.text;
  const nodes: LexicalNode[] = [row];
  const text = toMarkdown($runs(row, linkOf, nodes));
  if (nodes.every((node) => $getNodeByKey(node.getKey(), drawn) === node)) written.set(row, { text, nodes });
  return text;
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

// The one mapping of Lexical's nodes to blocks, for the page's rows ($rows) and for what a paste holds ($pasted):
// $blockOf for a node that stands by itself, and listKind and $row for a list's rows.

/** The kind a list's rows are. */
const listKind = (list: ListNode): Kind => (list.getListType() === "number" ? "number" : list.getListType() === "check" ? "todo" : "bullet");
/** A list's row as a block: its words, ticked or not, `depth` steps in, with the number it has (`start`). */
const $row = (item: ListItemNode, kind: Kind, depth: number, words: Run[] | string, start?: number): Loose => loose(kind, words, { checked: !!item.getChecked(), indent: depth, start });
/** The block a node is that stands by itself. None for a list, which is its rows, and for what is no block. `$read` reads its words. */
function $blockOf(node: LexicalNode, $read: (row: ElementNode) => Run[] | string): Loose | undefined {
  if ($isListNode(node)) return undefined;
  if ($isHorizontalRuleNode(node)) return loose("divider", []);
  if ($isTableNode(node)) return loose(node.getKind(), [{ text: node.getText(), marks: 0 }], node.getIds());
  if ($isCodeNode(node)) return loose(node.getLanguage() === MATH ? "math" : "code", [{ text: node.getTextContent(), marks: 0 }]);
  if ($isHeadingNode(node)) return loose(node.getTag() === "h1" ? "h1" : node.getTag() === "h2" ? "h2" : "h3", $read(node));
  if ($isQuoteNode(node)) return loose("quote", $read(node));
  if ($isCalloutNode(node)) return loose("callout", $read(node), node.getLook());
  return $isElementNode(node) ? loose("text", $read(node)) : undefined;
}

/** The page's rows, in order: each the node that is a block, and the block it holds. `drawn`: the state on the screen ($words). */
function $rows(drawn: EditorState): { key: NodeKey; block: Loose }[] {
  const rows: { key: NodeKey; block: Loose }[] = [];
  const list = (node: ListNode, depth: number) => {
    const kind = listKind(node);
    for (const item of node.getChildren()) {
      if (!$isListItemNode(item)) continue;
      if (!$setsIn(item)) rows.push({ key: item.getKey(), block: $row(item, kind, depth, $words(item, drawn)) });
      for (const under of item.getChildren().filter($isListNode)) list(under, depth + 1);
    }
  };
  for (const node of $getRoot().getChildren()) {
    const block = $blockOf(node, (row) => $words(row, drawn));
    if ($isListNode(node)) list(node, 0);
    else if (block) rows.push({ key: node.getKey(), block });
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
      const node = b.kind === "divider" ? $createHorizontalRuleNode() : isDrawn(b.kind) ? new TableNode(b.kind, b.text, b) : (b.kind === "math" ? $createCodeNode(MATH) : b.kind === "code" ? $createCodeNode() : b.kind === "callout" ? new CalloutNode(b) : b.kind === "quote" ? $createQuoteNode() : b.kind === "text" ? $createParagraphNode() : $createHeadingNode(b.kind as "h1" | "h2" | "h3")).append(...$inline(runsOf(b)));
      out.push(node);
      made(node, b);
      continue;
    }
    const type = b.kind === "number" ? "number" : b.kind === "todo" ? "check" : "bullet";
    const depth = b.indent ?? 0;
    lists.length = Math.min(lists.length, depth + 1);
    if (lists[depth]?.getListType() !== type) {
      lists.length = Math.min(lists.length, depth);
      // A row can be more than one step further in than the one before it: a list for each, as Tab makes them.
      while (lists.length <= depth) {
        const fresh = $createListNode(type);
        if (lists.length) lists.at(-1)!.append($createListItemNode().append(fresh));
        else out.push(fresh);
        lists.push(fresh);
      }
    }
    const item = $createListItemNode(type === "check" ? !!b.checked : undefined).append(...$inline(runsOf(b)));
    lists[depth]!.append(item);
    made(item, b);
  }
  return out;
}

/** Whether a list item holds lists and nothing else, which is how Lexical sets rows in: it is no row and takes no number. */
const $setsIn = (item: ListItemNode) => !item.isEmpty() && item.getChildren().every($isListNode);
/** ORDERED_LIST for "1. " and for the number the row would show: a typed list keeps no number, so the year in "2026. 12. 29." or the day in "24. Dezember" would be lost. */
const TYPED_NUMBER: ElementTransformer = {
  ...ORDERED_LIST,
  replace: (row, children, match, isImport) => {
    const above = row.getPreviousSibling();
    const next = $isListNode(above) && above.getListType() === "number" ? above.getStart() + above.getChildren().filter((item) => !$setsIn(item as ListItemNode)).length : 1;
    return (match[2] === "1" || match[2] === String(next)) && ORDERED_LIST.replace(row, children, match, isImport);
  },
};
/** The table whose cell the keyboard is in. */
export const tableAt = (): string | undefined => document.activeElement?.closest<HTMLElement>('[data-kind="table"]')?.dataset.for;
/** Whether a node stands as a block of its own: not words, a link or a break in a row. */
const $stands = (node: LexicalNode) => ($isElementNode(node) || $isDecoratorNode(node)) && !node.isInline();
/** Whether such a block is in it: Lexical puts a pasted table or rule from inside a div in a paragraph, and one from inside a link in the link, as if it was words. */
const $holds = (node: LexicalNode): boolean => $isElementNode(node) && node.getChildren().some((child) => $stands(child) || $holds(child));
/** The nodes, with whole blocks that a link is around in the link's place. Their words are the link's still ($runs). */
const $outOfLinks = (nodes: LexicalNode[]) => nodes.flatMap((node) => ($isLinkNode(node) && $holds(node) ? node.getChildren() : [node]));
/**
 * The rows as they are drawn, in the order they are drawn, whatever they are: a block at the page's own level, a list
 * row that has words of its own, and anything that stands as a block inside a list. A row whose words go on after a
 * list or a block inside it is there twice. $rows reads the same keys in the same order, or the file would be given
 * something else than the page shows (#check).
 */
function $drawn(): NodeKey[] {
  const keys: NodeKey[] = [];
  const list = (node: ListNode) => {
    for (const item of node.getChildren()) {
      if (!$isListItemNode(item)) {
        keys.push(item.getKey());
        continue;
      }
      let own = false;
      for (const child of item.getChildren()) {
        if ($isListNode(child)) list(child), (own = false);
        else if ($stands(child)) keys.push(child.getKey()), (own = false);
        else if (!own) keys.push(item.getKey()), (own = true);
      }
      // A row with nothing in it is a row.
      if (item.isEmpty()) keys.push(item.getKey());
    }
  };
  for (const node of $getRoot().getChildren()) $isListNode(node) ? list(node) : keys.push(node.getKey());
  return keys;
}

/**
 * What Lexical read from a paste or a drop (rich text from elsewhere, words selected in a page), as blocks, in their
 * order. The nodes are only read, and stay whole. Words that stand alone are a line. A list's rows keep their kind,
 * their level and their ticks; a line of words inside a row is a line of the row's words; and what stands as a block
 * inside a row (a rule, a heading) is a block after the row's words before it.
 */
function $pasted(nodes: LexicalNode[]): Loose[] {
  const out: Loose[] = [];
  let words: LexicalNode[] = [];
  const line = () => {
    if (words.length) out.push(loose("text", words.flatMap((node) => $runs([node], newLinkOf))));
    words = [];
  };
  /**
   * What a row, a quote or a callout holds, taken apart: its words are one block (`whole`), a line of words inside it
   * a line of them, and a list or a block inside it stands after the words before it, the list's rows `under` deep.
   */
  const apart = (holder: ElementNode, whole: (runs: Run[]) => Loose, depth: number, under: number) => {
    // The words so far. None yet: an item that holds only a list is how Lexical sets rows in.
    let own: Run[] | undefined = holder.isEmpty() ? [] : undefined;
    const flush = () => {
      if (own) out.push(whole(tidy(own)));
      own = undefined;
    };
    for (const child of $outOfLinks(holder.getChildren())) {
      if ($isListNode(child)) flush(), list(child, under);
      else if ($isParagraphNode(child) && !$holds(child)) own = [...(own?.length ? [...own, { text: "\n", marks: 0 }] : []), ...$runs(child, newLinkOf)];
      else if ($stands(child)) flush(), stand(child, depth);
      else own = [...(own ?? []), ...$runs([child], newLinkOf)];
    }
    flush();
  };
  const stand = (node: LexicalNode, depth: number) => {
    const block = $blockOf(node, (row) => $runs(row, newLinkOf));
    if ($isListNode(node)) list(node, depth);
    else if ($isQuoteNode(node)) apart(node, (runs) => loose("quote", runs), depth, 0);
    else if ($isCalloutNode(node)) apart(node, (runs) => loose("callout", runs, node.getLook()), depth, 0);
    else if (block && $isElementNode(node) && $holds(node)) apart(node, (runs) => loose(block.kind, runs), depth, 0);
    else if (block) out.push(block);
  };
  const list = (node: ListNode, depth: number) => {
    const kind = listKind(node);
    let n = node.getStart();
    for (const item of node.getChildren()) {
      if ($isListItemNode(item)) {
        // All rows from one item share its number.
        apart(item, (runs) => $row(item, kind, depth, runs, n), depth, depth + 1);
        if (!$setsIn(item)) n++;
      } else stand(item, depth);
    }
  };
  for (const node of $outOfLinks(nodes)) {
    if ($stands(node)) line(), stand(node, 0);
    else words.push(node);
  }
  line();
  return firstNumbers(out);
}

/** A picture whose bytes are in its address, of a type every browser shows. It is read as a media block that has its address for text, until it goes in (#pasted). */
const isInline = (img: HTMLImageElement) => /^data:image\/(png|jpeg|gif|webp);base64,./.test(img.src) && !isIcon(img);
const isIcon = (img: HTMLImageElement) => img.getAttribute("role") === "presentation" || parseFloat(img.getAttribute("width") ?? "") <= 32;
/** How many pictures the HTML of a paste or a drop shows that don't go in: a web address, or bytes of another type. An icon is none: a checkbox of Google Docs, an emoji. */
const picturesIn = (html: string) =>
  [...new DOMParser().parseFromString(html, "text/html").images].filter((img) => !isIcon(img) && !isInline(img)).length;

const leftOut = (lost: number) => new Error(`${lost > 1 ? `${lost} pictures were left out. Save each` : "A picture was left out. Save it"} as a file and drop it on the page.`);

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

/** The blocks at a moment and what was selected in them, always both: a selection is a count of characters, right only in these. */
type Shown = { blocks: Block[]; sel?: Sel };
/**
 * What is selected in blocks somebody changed since: each end with the words it was in, or else where `near` says.
 * Undefined where they are gone. A block moved from it, or into it, can put others that weren't selected between the
 * ends: then only the caret stays.
 */
function carrySel({ blocks, sel }: Shown, now: Block[], near: (at: Pos) => Pos | undefined = () => undefined): Sel | undefined {
  const [anchor, focus] = [sel?.anchor, sel?.focus].map((at) => at && (carryCaret(at, blocks.find((b) => b.id === at.id), now, BLOCKS, (b) => plain(runsOf(b))) ?? near(at)));
  if (!anchor || !focus) return undefined;
  const between = (all: Block[], { anchor, focus }: Sel) => {
    const [first, last] = [anchor, focus].map((at) => all.findIndex((b) => b.id === at.id)).sort((a, b) => a - b);
    return all.slice(first, last! + 1);
  };
  const had = new Set(between(blocks, sel!).map((b) => b.id));
  const others = between(now, { anchor, focus }).slice(1, -1).filter((b) => !had.has(b.id));
  return others.some((b) => blocks.some((one) => one.id === b.id)) ? { anchor: focus, focus } : { anchor, focus };
}
/** The same moment, had `edit` been made before it. */
const had = (shown: Shown, edit: Edit): Shown => {
  const blocks = edited(shown.blocks, edit);
  return { blocks, sel: carrySel(shown, blocks) };
};
type Step = { moves: MoveStep[]; before: Shown; after: Shown; words?: Edit["words"]; group?: string; at: number; /** The assistant made it, also once it is accepted: one object for each such step, which its copies keep. */ made?: object; /** The assistant's, and not accepted yet: the blocks it put or moved, and those it took out, each with the ones over it, the nearest first. */ flag?: { turn: string; put: string[]; gone: string[][] }; /** What it changed beside the blocks: the page's title, icon, tags and so on, as they were and as they became. */ page?: { before: Edit; after: Edit; /** Its files as the page's file had them, where `before` has what was typed in them last too. */ over?: Edit["filesFrom"] } };

/** A step without what it did to that which an edit after it changed too: that stays. */
function unread(step: Step, { put = [], remove = [], place: _, from: __, filesFrom: ___, ...page }: Edit): Step {
  const ids = new Set([...put.map((b) => b.id), ...remove]);
  const { before, after } = step;
  const kept = after.blocks.filter((b) => ids.has(b.id));
  const place = kept.filter((b) => !before.blocks.some((was) => was.id === b.id)).map(({ id }) => ({ id, after: after.blocks[after.blocks.findIndex((b) => b.id === id) - 1]?.id ?? null }));
  const less = (edit: Edit): Edit =>
    Object.fromEntries(
      Object.entries(edit).flatMap<[string, Edit[keyof Edit]]>(([key, value]) => {
        const same = page[key as keyof typeof page];
        if (same === undefined) return [[key, value]];
        if (key !== "files" && key !== "look") return [];
        const rest = Object.entries(value as object).filter(([one]) => !Object.hasOwn(same as object, one));
        return rest.length ? [[key, Object.fromEntries(rest)]] : [];
      }),
    );
  const beside = step.page && { ...step.page, before: less(step.page.before), after: less(step.page.after) };
  return { ...step, before: kept.length ? had(before, { put: kept, place }) : before, page: beside && Object.keys(beside.after).length ? beside : undefined };
}

/**
 * What turns a step's page fields from what it left (`from`) to `to`, on the page as it is now: a field someone changed
 * since stays as they left it, of the look each thing by itself, and of the tags only the ones the step added or removed change.
 */
function turned({ tags: left, files: held, look: wore, ...from }: Edit, { tags: aim, files: put, look: wear, ...to }: Edit, now: Page, over?: Edit["filesFrom"]): Edit {
  const back: Edit = Object.fromEntries(Object.entries(to).filter(([f]) => now[f as keyof typeof to & keyof Page] === from[f as keyof typeof from]));
  const look = Object.entries(wear ?? {}).filter(([key]) => (now.look?.[key as keyof PageLook] ?? null) === (wore?.[key as keyof PageLook] ?? null));
  if (look.length) back.look = Object.fromEntries(look);
  // Its files one at a time: one that was changed again since stays as it is.
  const files = Object.entries(put ?? {}).filter(([path]) => (now.files[path] ?? null) === (held?.[path] ?? null));
  if (files.length) {
    back.files = Object.fromEntries(files);
    // One it brings back may be there after all, with somebody else's words: it changes nothing in it but what was typed last (over).
    back.filesFrom = { ...Object.fromEntries(files.flatMap(([path, text]) => (text === null ? [] : [[path, over?.[path] ?? text]]))), ...filesFrom(back.files, now.files) };
  }
  if (!left || !aim) return back;
  return { ...back, tags: tagsAfter(aim, now.tags, left).slice(0, MAX.tags) };
}

/**
 * What the assistant changed that this person hasn't seen to: the blocks it is in, in runs that follow each other, and
 * the block over each place it took some out of (null: the page's top). With neither, it changed what is beside them. `title`: the page's name or icon too.
 */
export type Flagged = { /** Of more than one answer. */ earlier: boolean; runs: string[][]; gaps: (string | null)[]; title: boolean };

export interface EditorOptions {
  /** An id for a new block. */
  id(): string;
  /** The page as it is now, with everyone's changes. */
  page(): Page;
  moved(id: string): SawMove;
  /** The person changed the page: what changed. `undone`: the page before, where it takes back a step beside the blocks or makes it again. */
  onChange(edit: Edit, undone?: Page, assistant?: boolean): void;
  /** Puts a picture in the page's files, from its data: address: the text of its media block. Throws where it can't be read (atob's DOMException) or kept. */
  onPicture(src: string): string;
  /** Files are copied, by their media blocks' texts: the id of what is noted of them, for the clipboard. */
  onCopyFiles(texts: string[]): string;
  /** Files come with a paste, and `note`, the id it has for them, if any: the texts of their media blocks here, in the same order. */
  onPasteFiles(texts: string[], note: string): string[];
  /** What the person put in the page, or a picture of it, can't be kept: that wasn't drawn. */
  onProblem(error: unknown): void;
  /** What is selected, or the "/" or "@" being typed after, changed. */
  onSelect(): void;
  /** A key, before the editor acts on it. True: it is taken. */
  onKey(e: KeyboardEvent): boolean;
  /** The "/" or "@" menu has something to show, or waits for it. */
  offered(): boolean;
  /** The caret left the first block upward. */
  onTop(): void;
  /** A link was pressed to be opened. */
  onOpen(href: string): void;
  /** A day in the words was pressed, by someone who can change it: `redate` changes that one. */
  onDate(day: string): void;
  /** ⌘K: a link is asked for. */
  onLink(): void;
}

/** Where a drawn link goes: a link to a page says it in its rel (linked, above). */
const hrefOf = (a: Element) => linkOf(a.getAttribute("rel") ?? "") ?? linkOf(a.getAttribute("href") ?? "");

/**
 * An Undo's or a Redo's edit: a block it brings back may be there still, or again, as somebody else wrote in it. It says of
 * such a block that it changes nothing in it, so their words stay.
 */
const back = ({ from = [], ...edit }: Edit): Edit => {
  // Older pages omit guesses. Say explicitly when Undo takes the last one away.
  if (edit.put) edit.put = edit.put.map((b) => b.boxIds && !b.guessedBoxIds && from.some((f) => f.id === b.id && f.guessedBoxIds?.length) ? { ...b, guessedBoxIds: [] } : b);
  const all = [...from, ...(edit.put?.filter((b) => !from.some((f) => f.id === b.id)) ?? [])];
  return { ...edit, ...(all.length && { from: all }) };
};

export class Editor {
  blocks: Block[] = [START];
  /** The day that was pressed, found again where its row was drawn anew since: the `n`th of its block's `of` links to that day. */
  #dated: { id: string; href: string; n: number; of: number } | undefined;
  slash: Slash | undefined;
  /** The blocks picked whole, in the page's order: by a band dragged over them (main.tsx), or ⌘A while some are. */
  picks: string[] = [];
  /** What was drawn last is this person's own change, not the file's. */
  mine = false;
  readonly #root: HTMLElement;
  readonly #opts: EditorOptions;
  readonly #editor: LexicalEditor;
  /** The block each row is, by the row's key, and each block's row. */
  #ids = new Map<NodeKey, string>();
  #keys = new Map<string, NodeKey>();
  /** The number of each block that keeps one (Block.start). Lexical gives a list one for reasons of its own: "4. " typed right under a 3 goes on in that list, and keeps none here. */
  #starts = new Map<string, number>();
  /**
   * The file's block each of the editor's was drawn from, while this person hasn't changed it. Lexical may write a
   * block its own way (some other spelling of a mark): the file's is still the same block.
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
  #moves = new MoveHistory();
  /** The blocks the update on its way moves. Set in the update: an Undo's key runs inside another one, and its own is drawn after that. */
  #moving?: Placement[];
  /** Says of the update on its way whether it split or joined a paragraph, and where the words went (Edit's `words`). */
  #words?: (prev: Block[], next: Block[]) => Edit["words"];
  #undo: Step[] = [];
  #redo: Step[] = [];
  /** The assistant's changes the person took back, or made again, since it read the page (told), by their `made`. */
  #undone = new Set<object>();
  /** The rows as #check read them, for the draw that follows. */
  #ready: { blocks: Block[]; ids: Map<NodeKey, string> } | undefined;
  /** The place of a block that somebody took from under the caret, or of the ones picked (alto-ui/gap), while the caret is still where that left it (`sel`). */
  #gap?: Gap & { sel?: Sel };
  /** What is selected, while a control that works on it has the keyboard (hold). Apart from #at: the browser moves its own selection to the page's start as rows are drawn again. */
  #holds?: Sel;
  /** The line made under the blocks picked for what is being pasted (#under). */
  #line?: string;
  /** When the word being composed was begun. */
  #begun = 0;
  /** Lines the browser puts in by itself, the place they are for, and since when they were composed. Until they are pasted there (#putLines), what becomes of the tree is left unread. */
  #lines?: { text: string; at: Sel; since?: number };
  /** When lines were found in the page's element (#found): an input event made before that is about them too. */
  #taken = 0;
  readonly #off: () => void;

  constructor(root: HTMLElement, opts: EditorOptions) {
    this.#root = root;
    this.#opts = opts;
    const editor = (this.#editor = createEditor({
      namespace: "pages",
      nodes: [HeadingNode, QuoteNode, CalloutNode, ListNode, ListItemNode, LinkNode, CodeNode, HorizontalRuleNode, TableNode],
      // Underline and strike are classes on Lexical's spans; bold, italic and code are elements of their own.
      theme: { text: { underline: "u", strikethrough: "s", underlineStrikethrough: "u s" } },
      html: { import: { del: struck, strike: struck, ul: markTodos, th: apartHeading, br: endsLine, p: wordRow } },
      onError: (e) => console.error(e),
    }));
    const stop = new AbortController();
    const on = { signal: stop.signal };
    // Before Lexical's own, which are on the root too: a key the page takes never reaches them.
    root.addEventListener("keydown", (e) => this.#key(e), { ...on, capture: true });
    root.addEventListener("copy", (e) => this.#copy(e, false), { ...on, capture: true });
    root.addEventListener("cut", (e) => this.#copy(e, true), { ...on, capture: true });
    root.addEventListener("paste", (e) => (this.#gap && this.#editable && this.#fillGap(), this.#under(e)), { ...on, capture: true });
    root.addEventListener("beforeinput", (e) => this.#typed(e), { ...on, capture: true });
    root.addEventListener("input", (e) => this.#found(e as InputEvent), { ...on, capture: true });
    const copies = ["copy", "cut", "dragstart"];
    for (const type of copies) root.addEventListener(type, () => (copying = true), { ...on, capture: true });
    root.addEventListener("mousedown", (e) => this.#press(e), on);
    root.addEventListener("click", (e) => this.#click(e), on);
    root.addEventListener("dblclick", () => this.#twice(), on);
    // A composition can't be kept out, as other typing is.
    root.addEventListener("compositionstart", () => ((this.#begun = Date.now()), this.picks.length && this.#letGo()), { ...on, capture: true });
    root.addEventListener("compositionend", () => setTimeout(() => this.#waiting && this.set(this.#waiting)), on);
    this.#off = mergeRegister(
      registerRichText(editor),
      // Lexical runs the root's after every other, once for all an update did, before it draws any of it.
      editor.registerNodeTransform(RootNode, () => this.#check()),
      registerList(editor),
      // Words copied from a list's first row on have its number.
      editor.registerNodeTransform(ListNode, (list) => {
        const first = list.getChildren().find((item) => !$isListNode($isElementNode(item) ? item.getFirstChild() : null));
        const start = this.#starts.get(this.#ids.get(first?.getKey() ?? "") ?? "") ?? 1;
        if (list.getStart() !== start) list.setStart(start);
      }),
      editor.registerCommand(PASTE_COMMAND, (e) => (this.#hold(e instanceof ClipboardEvent ? e.clipboardData : null), this.#paste(e) || (e instanceof ClipboardEvent && this.#fromWord(e, e.clipboardData)) || this.#sayLost()), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(DROP_COMMAND, (e) => (this.#hold(e.dataTransfer), this.#sayLost()), COMMAND_PRIORITY_HIGH),
      // A drop from another window comes as input, after DROP_COMMAND.
      editor.registerCommand(CONTROLLED_TEXT_INSERTION_COMMAND, (e) => typeof e !== "string" && !!e.dataTransfer && (this.#intoCode(e, e.dataTransfer) || this.#fromWord(e, e.dataTransfer)), COMMAND_PRIORITY_HIGH),
      // What Lexical read from a paste or a drop, before it places it, with the place it would put it.
      editor.registerCommand(SELECTION_INSERT_CLIPBOARD_NODES_COMMAND, ({ nodes, selection }) => this.#pasted(nodes, selection), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(INSERT_PARAGRAPH_COMMAND, () => this.#paragraph(), COMMAND_PRIORITY_HIGH),
      ...[DELETE_CHARACTER_COMMAND, DELETE_WORD_COMMAND, DELETE_LINE_COMMAND].map((command) => editor.registerCommand(command, (back) => this.#picksBeside(back) || this.#paragraph(back), COMMAND_PRIORITY_HIGH)),
      // Undo asked for some other way than its keys (a menu, a shake): the page's own, as the keys'.
      editor.registerCommand(UNDO_COMMAND, () => (this.undo(), true), COMMAND_PRIORITY_HIGH),
      editor.registerCommand(REDO_COMMAND, () => (this.undo(true), true), COMMAND_PRIORITY_HIGH),
      editor.registerUpdateListener(({ tags, dirtyElements, dirtyLeaves }) => this.#updated(tags, dirtyElements.size > 0 || dirtyLeaves.size > 0)),
      () => stop.abort(),
      // Markdown that is typed turns into what it stands for.
      registerMarkdownShortcuts(editor, [HEADING, QUOTE, CHECK_LIST, UNORDERED_LIST, TYPED_NUMBER, RULE, CODE, INLINE_CODE, BOLD_ITALIC_STAR, BOLD_STAR, ITALIC_STAR, STRIKETHROUGH, HIGHLIGHT]),
    );
    editor.update(() => this.#build([START]), { tag: REMOTE, discrete: true });
    editor.setRootElement(root);
    // After Lexical's own, which it has just put on the root.
    for (const type of copies) root.addEventListener(type, () => (copying = false), on);
    // Firefox ends a composition with the input event after it.
    for (const type of ["compositionend", "input"]) root.addEventListener(type, () => this.#putLines(), on);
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
  /** A block's element. That of a table, media or another block that Drawn (main.tsx) draws over it is only its room, with nothing in it. */
  el(id: string): HTMLElement | undefined {
    const key = this.#keys.get(id);
    return (key && this.#editor.getElementByKey(key)) || undefined;
  }

  // The file's blocks into the tree

  /** The whole tree made of these blocks. `given`: they are the file's own, to compare what it says next with. */
  #build(blocks: Block[], given = false) {
    this.#ids = new Map();
    this.#keepStarts(blocks);
    if (given) this.#from = new Map(blocks.map((b) => [b.id, b]));
    $getRoot()
      .clear()
      .append(...$nodes(blocks, (node, b) => this.#ids.set(node.getKey(), b.id)));
    // The rows are new: a selection put in them right after finds them by these.
    this.#keys = new Map([...this.#ids].map(([key, id]) => [id, key]));
  }

  #keepStarts(blocks: Block[]) {
    this.#starts = new Map(blocks.flatMap((b) => (b.start === undefined ? [] : [[b.id, b.start]])));
  }

  /** The file's blocks as they are now. What this person has selected stays where it is in the words. `table`: the one the keyboard was in before the page was drawn with them. */
  set(blocks: Block[], force = false, table = tableAt()) {
    if (this.#editor.isComposing() && !force) return void (this.#waiting = blocks);
    this.#waiting = undefined;
    const phantom = !blocks.length;
    if (phantom && this.#phantom && !force) return;
    const next = phantom ? [START] : blocks;
    // What the editor has is what the file says, or was drawn from it and not changed since.
    const drawn = (b: Block, mine: Block | undefined) => !!mine && b.id === mine.id && (same(b, mine) || same(b, this.#from.get(mine.id)));
    if (!force && next.length === this.blocks.length && next.every((b, i) => drawn(b, this.blocks[i]))) return;
    const stays = phantom ? this.#carried(next) : this.#stays(next, table);
    // Only words changed, each block where and what it was: those rows alone are drawn again.
    const inPlace = !force && next.length === this.blocks.length && next.every((b, i) => b.id === this.blocks[i]!.id && b.kind === this.blocks[i]!.kind && b.indent === this.blocks[i]!.indent && b.start === this.blocks[i]!.start && b.kind !== "divider");
    this.#phantom = phantom;
    this.#editor.update(
      () => {
        if (!inPlace) this.#build(next, true);
        else
          next.forEach((b, i) => {
            if (drawn(b, this.blocks[i])) return;
            const row = $getNodeByKey(this.#keys.get(b.id)!);
            if ($isTableNode(row)) {
              row.setText(b.text, b);
              this.#from.set(b.id, b);
            }
            if (!$isElementNode(row)) return;
            row.clear().append(...$inline(runsOf(b)));
            if ($isListItemNode(row) && b.kind === "todo") row.setChecked(!!b.checked);
            if ($isCalloutNode(row) && !sameLook(row.getLook(), b)) row.setLook(b);
            this.#from.set(b.id, b);
          });
        if (stays) this.#select(stays);
        else if (!inPlace) $setSelection(null);
      },
      { tag: [REMOTE, SKIP_SCROLL_INTO_VIEW_TAG, ...this.#elsewhere()], discrete: true },
    );
  }

  /** For an update while the keyboard is outside the words, in a table's cell or the title: Lexical would put the selection back where it last was in them, and the keyboard with it. */
  #elsewhere(): string[] {
    return document.activeElement === this.#root ? [] : [SKIP_DOM_SELECTION_TAG];
  }

  /** The selection as the screen has it now. */
  #now(): Sel | undefined {
    // The state that is drawn. editor.read would end an update this is asked in, a key's Undo, before it has drawn anything.
    return this.#editor.getEditorState().read(
      () => {
        const s = $createRangeSelectionFromDom(getSelection(), this.#editor);
        const [anchor, focus] = s ? [this.#pos(s.anchor), this.#pos(s.focus)] : [];
        return anchor && focus ? { anchor, focus } : this.#at;
      },
      { editor: this.#editor },
    );
  }

  /** What is selected while the keyboard is in the words, as the screen has it: the browser tells of a new selection only a moment after it is made. Or what a control holds (hold). */
  #kept(): Sel | undefined {
    return document.activeElement === this.#root ? this.#now() : this.#holds;
  }

  /**
   * While a control that works on what is selected is open and has the keyboard (the pages to link to, a link's field),
   * that stays with its words as it does while the keyboard is in them. Elsewhere, in the title say, it is let go.
   */
  hold(on: boolean) {
    this.#holds = on && !this.picks.length ? this.#sel() : undefined;
    // The place of a line that was taken away is for what is typed next, unless the keyboard went elsewhere.
    if (!on && document.activeElement !== this.#root) this.#gap = undefined;
  }

  /** What is selected (#kept), in the page's `next` blocks. */
  #carried(next: Block[]): Sel | undefined {
    const sel = this.#kept();
    const near = ({ id }: Pos): Pos => ({ id: next[Math.min(Math.max(this.#index(id), 0), next.length - 1)]!.id, at: 0 });
    return carrySel({ blocks: this.blocks, sel }, next, near);
  }

  /**
   * What drawing somebody else's `next` blocks selects while the keyboard is in the words, or a control holds
   * what is selected (hold). The caret stays with its words, and blocks picked whole stay picked (undefined). Where all
   * of that is gone, the caret goes near, and the place is kept (#gap): with none the browser would type at the page's start.
   */
  #stays(next: Block[], table = tableAt()): Sel | undefined {
    const was = this.#gap;
    this.#gap = undefined;
    // The keyboard may be in a table, which is no part of the words: once that is gone, it is in the page again.
    const inside = table && !next.some((b) => b.id === table) ? table : undefined;
    if (inside) this.#root.focus({ preventScroll: true });
    if (document.activeElement !== this.#root && !this.#holds) return undefined;
    const now = this.picks.length || inside ? undefined : this.#kept();
    const lost = this.picks[0] ?? inside ?? now?.focus.id;
    if (!lost || this.picks.some((id) => next.some((b) => b.id === id))) return undefined;
    const [had, ids] = [this.blocks.map((b) => b.id), next.map((b) => b.id)];
    const place = was && gapAfter(was, had, ids);
    const kept = carrySel({ blocks: this.blocks, sel: now }, next);
    if (kept) {
      if (place) this.#gap = { ...place, sel: kept };
      return kept;
    }
    const gap = place ?? gapOf(had, lost, ids);
    const sel = this.#near(next, gapIndex(gap, ids));
    this.#gap = { ...gap, sel };
    return sel;
  }

  /** A line of this person's own where the block was that somebody took away, with the caret after what is in it. */
  #fillGap(runs: Run[] = []) {
    const i = gapIndex(this.#gap!, this.blocks.map((b) => b.id));
    this.#gap = undefined;
    const line = made(this.#opts.id(), "text", runs);
    this.#rebuild([...this.blocks.slice(0, i), line, ...this.blocks.slice(i)], caret(line.id, len(line)));
  }

  // The tree back into blocks

  /** The tree's rows as blocks, and which block each row is. */
  #read(): { blocks: Block[]; ids: Map<NodeKey, string> } {
    const rows = $rows(this.#editor.getEditorState());
    const kept = new Set(rows.flatMap((row) => this.#ids.get(row.key) ?? []));
    const ids = new Map<NodeKey, string>();
    const last = new Map(this.blocks.map((b) => [b.id, b]));
    const blocks = rows.map((row, i) => {
      // A row Lexical made in another's place (a paragraph turned heading) is the same block: it keeps its id.
      const was = this.blocks[i]?.id;
      const id = this.#ids.get(row.key) ?? (was && !kept.has(was) ? was : this.#opts.id());
      kept.add(id);
      ids.set(row.key, id);
      // One that says what it did is the one there was: Undo keeps the page's blocks at every step.
      const start = row.block.kind === "number" ? this.#starts.get(id) : undefined;
      const now = { id, ...row.block, ...(start !== undefined && { start }) };
      const had = last.get(id);
      return had && same(had, now) ? had : now;
    });
    return { blocks, ids };
  }

  /** Whether the file would keep the page with these blocks, and with `page` changed: asked before they are drawn. If not, it is said why. */
  #keeps(next: Block[], page: Edit = {}): boolean {
    try {
      readEdit({ ...page, ...changes(this.#phantom ? [] : this.blocks, next, this.#moving) }, this.#opts.page());
      return true;
    } catch (e) {
      this.#opts.onProblem(e);
      return false;
    }
  }

  /**
   * Every change this person makes, whichever way it came in (typed, pasted plain or rich, dropped, from a menu), before
   * it is drawn: one the file wouldn't keep is undone here, and leaves nothing to draw, to send or for Undo. So is one
   * that draws something the rows don't read, or in another order ($drawn): what is on the page is what the file is
   * given. A paste or a drop doesn't come to that: it is placed as blocks (#putIn).
   */
  #check() {
    this.#ready = undefined;
    if (this.#lines || $hasUpdateTag(REMOTE) || $hasUpdateTag(UNDOING)) return;
    const ready = this.#read();
    const line = this.#line;
    this.#line = undefined;
    // With nothing in it but that line, nothing came of the paste.
    const none = line && ready.blocks.length === this.blocks.length + 1 && ready.blocks.some((b) => b.id === line && b.kind === "text" && !b.text);
    const drawn = $drawn();
    const read = [...ready.ids.keys()];
    if (drawn.length !== read.length || drawn.some((key, i) => key !== read[i])) this.#opts.onProblem(new Error("That can't be put there, so the page is as it was. Put it on a line of its own."));
    else if (!none && this.#keeps(ready.blocks)) return void (line && this.choose([]), (this.#ready = ready));
    $addUpdateTag(REMOTE);
    this.#build(this.blocks);
    // Blocks that were picked still are, with no caret.
    const sel = line ? undefined : this.#sel();
    if (!sel || !this.#select(sel)) $setSelection(null);
  }

  /** The selection at Enter or deletion, before Lexical acts on it. */
  #paragraph(back?: boolean): false {
    const s = $getSelection();
    if (!$isRangeSelection(s)) return false;
    const anchor = this.#pos(s.anchor);
    const focus = this.#pos(s.focus);
    if (!anchor || !focus || anchor.id !== focus.id) return false;
    const { from, to, collapsed } = this.#range({ anchor, focus });
    const i = this.#index(from.id) - (back ? 1 : 0);
    $addUpdateTag(PARAGRAPH);
    this.#words = (prev, next) => {
      const split = back === undefined;
      const [one, two] = split ? [prev, next] : [next, prev];
      if (two.length !== one.length + 1 || one.some((b, j) => j !== i && b.id !== two[j < i ? j : j + 1]?.id)) return;
      const [whole, first, second] = [one[i], two[i], two[i + 1]];
      if (!whole || !first || !second || [whole, first, second].some((b) => SOLIDS.includes(b.kind))) return;
      const text = plain(runsOf(whole));
      const start = { id: second.id, at: 0 };
      if (split) {
        // At the start either half can keep the old id.
        if (first.id !== whole.id && (from.at !== 0 || second.id !== whole.id)) return;
        if (plain(runsOf(first)) !== text.slice(0, from.at) || plain(runsOf(second)) !== text.slice(to.at)) return;
        return { from: to, to: start };
      }
      if (!collapsed || first.id !== whole.id || from.at !== (back ? 0 : len(first))) return;
      if (text !== plain(runsOf(first)) + plain(runsOf(second))) return;
      return { from: start, to: { id: whole.id, at: len(first) } };
    };
    return false;
  }

  /** After every change Lexical made or was given: the rows read back, marked, and what this person changed handed on. */
  #updated(tags: Set<string>, changed: boolean) {
    if (this.#lines) return;
    const prev = this.blocks;
    const words = tags.has(PARAGRAPH) || tags.has(UNDOING) ? this.#words : undefined;
    this.#words = undefined;
    const moving = this.#moving;
    this.#moving = undefined;
    this.#editor.getEditorState().read(() => {
      if (changed) {
        const { blocks, ids } = this.#ready ?? this.#read();
        this.#ready = undefined;
        this.blocks = blocks;
        this.#ids = ids;
        this.#keys = new Map([...ids].map(([key, id]) => [id, key]));
        this.#keepStarts(blocks);
      }
      const s = $getSelection();
      const anchor = $isRangeSelection(s) ? this.#pos(s.anchor) : undefined;
      const focus = $isRangeSelection(s) ? this.#pos(s.focus) : undefined;
      this.#at = anchor && focus ? { anchor, focus } : undefined;
      this.#marks = $isRangeSelection(s) ? FORMATS.reduce((all, [mark, format]) => all | (s.hasFormat(format) ? BIT[mark] : 0), 0) : 0;
    });
    const was = this.#holds ?? this.#last;
    if (this.#at) this.#last = this.#at;
    if (this.#holds && (changed || document.activeElement === this.#root)) this.#holds = this.#at ?? this.#holds;
    if (this.#gap && !this.#holds && JSON.stringify(this.#gap.sel) !== JSON.stringify(this.#at)) this.#gap = undefined;
    if (changed) this.mine = !tags.has(REMOTE);
    if (changed) this.#dress();
    // What was typed over a block (write) says nothing of where the caret in the words is.
    const sels = tags.has(SKIP_DOM_SELECTION_TAG) ? {} : { was, now: this.#at };
    if (changed && !tags.has(REMOTE)) this.#mine(prev, sels, tags.has(UNDOING), words?.(prev, this.blocks), moving, tags.has(HISTORY_PUSH_TAG));
    this.#slashed(prev);
    this.#opts.onSelect();
  }

  /** This person's change, from `prev` to what the blocks are now: remembered for Undo with what was selected before it and after, and handed on as an Edit. */
  #mine(prev: Block[], sels: { was?: Sel; now?: Sel }, undoing: boolean, words: Edit["words"], moving: Placement[] | undefined, apart: boolean) {
    const next = this.blocks;
    // An adjacent swap can be made by moving either block. Keep the one the drag or edit named.
    const edit = changes(this.#phantom ? [] : prev, next, moving);
    // Each says which moves of the block the page knew of: its own list holds none.
    if (edit.place) edit.place = edit.place.map((p) => (p.move ? { ...p, ...(moving?.find(({ id }) => id === p.id) ?? this.#opts.moved(p.id)), after: p.after } : p));
    if (!Object.keys(edit).length) return;
    // START has the same id for everyone: two who begin an empty page at once write in one block, each from nothing.
    if (this.#phantom) edit.from = [START];
    if (words) edit.words = words;
    this.#phantom = false;
    for (const b of edit.put ?? []) this.#from.delete(b.id);
    if (!undoing) {
      // Typing in one block is one change until a second passes. What a typed Markdown shortcut makes of it (apart) is a
      // change of its own, so Undo gives back the words as typed.
      const one = !apart && !words && !edit.place && !edit.remove && edit.put?.length === 1 ? `type:${edit.put[0]!.id}` : undefined;
      const last = this.#undo.at(-1);
      const now = Date.now();
      // What somebody else wrote between two of its keys is before it too, or Undo would take their words as well.
      const before = one && last?.group === one && now - last.at < 1000 ? (last.after.blocks === prev ? last.before : had(last.before, changes(last.after.blocks, prev, undefined))) : undefined;
      const after = { blocks: next, sel: sels.now };
      const ids = new Set(prev.map((b) => b.id));
      if (last && before?.blocks.every((b) => ids.has(b.id))) Object.assign(last, { before, after, at: now });
      else this.#undo.push({ moves: this.#movesIn(edit), before: { blocks: prev, sel: sels.was }, after, words, group: one, at: now });
      if (this.#undo.length > 200) this.#undo.shift();
      this.#redo = [];
    }
    this.#opts.onChange(undoing ? back(edit) : edit, undefined, this.#assistant);
  }

  /** Each row's element says which block it is and what kind, for the styles and for what finds blocks on the screen. */
  #dress() {
    const rows = numbered(this.blocks);
    const chosen = new Set(this.picks);
    if (chosen.size) this.picks = this.blocks.filter((b) => chosen.has(b.id)).map((b) => b.id);
    const flagged = new Set(this.flagged?.runs.flat());
    for (const [i, b] of this.blocks.entries()) {
      const el = this.el(b.id);
      if (!el) continue;
      el.classList.add("blk");
      // Lexical gives a whole list one direction, by its first words. Each row goes by its own, as every other block does.
      if (el.localName === "li" && el.dir !== "auto") el.dir = "auto";
      el.classList.toggle("is-chosen", chosen.has(b.id));
      el.classList.toggle("is-flagged", flagged.has(b.id));
      if (flagged.has(b.id) && (b.kind === "divider" || !SOLIDS.includes(b.kind))) el.setAttribute("aria-description", "Changed by the assistant");
      else el.removeAttribute("aria-description");
      const data = { id: b.id, kind: b.kind, color: b.color, ink: b.ink, indent: b.indent || undefined, checked: b.checked ? "" : undefined, empty: b.kind !== "divider" && !b.text ? "" : undefined, n: rows[i]?.n };
      for (const [name, value] of Object.entries(data)) {
        if (value === undefined) delete el.dataset[name];
        else if (el.dataset[name] !== String(value)) el.dataset[name] = String(value);
      }
    }
  }

  /** The blocks as the person just made them, whole blocks at a time: drawn, and through #updated handed on. */
  #rebuild(next: Block[], sel?: Sel, options?: { tag?: string | string[]; words?: Edit["words"]; moving: Placement[] }) {
    const { tag, words, moving } = options ?? {};
    if (!next.length) {
      next = [made(this.#opts.id(), "text", [])];
      sel = caret(next[0]!.id, 0);
    }
    this.#editor.update(
      () => {
        if (tag === UNDOING) this.#words = () => words;
        this.#moving = moving;
        this.#build(next);
        if (sel && this.#select(sel)) return;
        $setSelection(null);
      },
      { tag, discrete: true },
    );
    if (sel && !tag?.includes(SKIP_DOM_SELECTION_TAG)) this.#editor.focus();
  }

  // The selection

  /** The row a node is in. `ids`: the rows as they are in an update that isn't drawn yet (#spot). */
  #row(node: LexicalNode, ids = this.#ids): LexicalNode | undefined {
    for (let n: LexicalNode | null = node; n; n = n.getParent()) if (ids.has(n.getKey())) return n;
    return undefined;
  }

  /** A point of Lexical's selection as a place in a block. */
  #pos(point: PointType, ids = this.#ids): Pos | undefined {
    const node = point.getNode();
    const row = this.#row(node, ids);
    const id = row && ids.get(row.getKey());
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
    // A caret takes after the words it is put behind, as one put there by a press does: what is typed next goes on in their marks.
    const behind = range.isCollapsed() ? range.anchor.getNode() : undefined;
    if ($isTextNode(behind)) {
      range.format = behind.getFormat();
      range.style = behind.getStyle();
    }
    $setSelection(range);
    return true;
  }

  /** The selection, or what it was before a control took the focus. */
  #sel(): Sel | undefined {
    const sel = this.#holds ?? this.#at ?? this.#last;
    return sel && this.#block(sel.anchor.id) && this.#block(sel.focus.id) ? sel : undefined;
  }

  /** A selection in the page's order. */
  #range(sel: Sel): { from: Pos; to: Pos; collapsed: boolean } {
    const i = this.#index(sel.anchor.id);
    const j = this.#index(sel.focus.id);
    const [from, to] = i > j || (i === j && sel.anchor.at > sel.focus.at) ? [sel.focus, sel.anchor] : [sel.anchor, sel.focus];
    return { from, to, collapsed: samePos(from, to) };
  }

  /**
   * A selection without a block at either end that nothing of is selected: a triple click in Chrome ends at the start of the next block,
   * as Shift and an arrow do. What works on the blocks selected goes by this.
   */
  #tight(sel: Sel): Sel {
    const { from, to } = this.#range(sel);
    let [i, j] = [this.#index(from.id), this.#index(to.id)];
    const [first, last] = [i, j];
    if (i < j && to.at === 0) j--;
    if (i < j && from.at > 0 && from.at === len(this.blocks[i]!)) i++;
    if (i === first && j === last) return sel;
    const start = i === first ? from : { id: this.blocks[i]!.id, at: 0 };
    const end = j === last ? to : { id: this.blocks[j]!.id, at: len(this.blocks[j]!) };
    return from === sel.anchor ? { anchor: start, focus: end } : { anchor: end, focus: start };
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
    // A field takes the browser selection, and replacing rows can collapse it to the start of the page.
    // Measure the words the control holds in the new rows without putting the keyboard back in them.
    const sel = this.#holds ?? this.#at;
    if (!sel) return undefined;
    if (!this.#holds) {
      const s = getSelection();
      if (!s?.rangeCount || !this.#root.contains(s.focusNode)) return undefined;
    }
    const { from, to, collapsed } = this.#range(sel);
    const start = this.el(from.id);
    if (!start) return undefined;
    if (collapsed) return caretBox(start, from.at);
    const end = this.el(to.id);
    if (!end) return undefined;
    const range = document.createRange();
    range.setStart(...placeAt(start, from.at));
    range.setEnd(...placeAt(end, to.at));
    return range.collapsed ? undefined : range.getBoundingClientRect();
  }

  /** What the selection is made of, for the controls. */
  chosen(): Chosen | undefined {
    if (this.picks.length) {
      const chosen = new Set(this.picks);
      const picked = this.blocks.filter((b) => chosen.has(b.id));
      const runs = picked.flatMap((b) => (worded(b) ? runsOf(b) : []));
      const href = runs[0]?.href;
      return { collapsed: false, whole: true, marks: runs.length ? runs.reduce((all, run) => all & run.marks, ~0) : 0, href: runs.every((run) => run.href === href) ? href : undefined, kind: picked.every((b) => b.kind === picked[0]!.kind) ? picked[0]!.kind : undefined, ids: this.picks };
    }
    const sel = this.#sel();
    if (!sel) return undefined;
    const range = this.#range(sel);
    const parts = this.#parts(this.#range(this.#tight(sel)));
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
        if ((this.#holds || !$isRangeSelection($getSelection())) && !this.#select(sel)) return;
        change();
      },
      { discrete: true },
    );
    this.#editor.focus();
  }

  /** The page has the focus again, with what was selected before a control took it: a field takes the selection as well. */
  back() {
    this.#root.focus({ preventScroll: true });
    if (!this.picks.length) this.#act(() => {});
  }

  // Changes

  get canUndo() {
    return this.#undo.length > 0;
  }
  get canRedo() {
    return this.#redo.length > 0;
  }

  /** Takes back this person's last change, or with `again` makes it once more: only the blocks it touched, as they were. Answers whether that changed block `id`, such as the table whose cell asked. */
  undo(again = false, id = ""): boolean {
    const step = this.#editable && (again ? this.#redo : this.#undo).pop();
    if (!step) return false;
    const was = this.#block(id);
    this.#turn(step, again);
    this.#opts.onSelect();
    const now = this.#block(id);
    return !!now && !same(now, was);
  }

  /** What the assistant changed that waits for this person's Accept or Undo. An undo of theirs takes the mark with it, and a redo brings it back. */
  get flagged(): Flagged | undefined {
    const steps = this.#undo.filter((step) => step.flag);
    if (!steps.length) return undefined;
    const put = new Set(steps.flatMap((step) => step.flag!.put));
    const runs: string[][] = [];
    this.held.forEach((b, i) => {
      if (!put.has(b.id)) return;
      if (i && put.has(this.held[i - 1]!.id)) runs.at(-1)!.push(b.id);
      else runs.push([b.id]);
    });
    const at = new Map(this.held.map((b, i) => [b.id, i]));
    const gaps = new Set(steps.flatMap((step) => step.flag!.gone.map((over) => over.find((id) => at.has(id)) ?? null)));
    // Beside a block that is marked, the mark says it.
    const alone = [...gaps].filter((id) => !(id && put.has(id)) && !put.has(this.held[id === null ? 0 : at.get(id)! + 1]?.id ?? ""));
    return { earlier: lastAnswer(steps, (step) => step.flag!.turn).earlier, runs, gaps: this.held.length ? alone : [], title: steps.some((step) => step.page && ("title" in step.page.after || "icon" in step.page.after)) };
  }
  /** The person took back something the assistant changed, or made it again, and it hasn't read the page since. */
  get undone() {
    return this.#undone.size > 0;
  }
  /** It reads the page now. Answers whether there was something. */
  told(): boolean {
    const { undone } = this;
    this.#undone.clear();
    if (undone) this.#opts.onSelect();
    return undone;
  }
  /** The person has seen to what the assistant changed: it stays, theirs to undo as before. */
  accept() {
    for (const step of [...this.#undo, ...this.#redo]) step.flag = undefined;
    this.#dress();
    this.#opts.onSelect();
  }
  /** Takes back the last answer still marked. Earlier answers stay marked. Redo makes it again. */
  refuse() {
    if (!this.#editable) return;
    const { last } = lastAnswer(this.#undo.filter((step) => step.flag), (step) => step.flag!.turn);
    if (!last.length) return;
    const steps = [...last].reverse();
    this.#undo = this.#undo.filter((step) => !last.includes(step));
    // Each is taken back from what the one before it left, which the page's file doesn't have yet.
    let page = this.#opts.page();
    for (const step of steps) page = this.#turn(step, false, page);
    this.#opts.onSelect();
  }

  #movesIn({ place = [] }: Edit): MoveStep[] {
    return place.filter((p) => p.move).map((p) => this.#moves.step(p));
  }

  /** A step taken back, or made `again`: what it changes in the blocks as they are. */
  #turned(step: Step, again: boolean) {
    const [from, to] = again ? [step.before, step.after] : [step.after, step.before];
    // The same blocks move back that moved: of two that changed places, a list alone can't tell which did.
    const change = back(changes(from.blocks, to.blocks, step.moves));
    const ids = new Set(from.blocks.map((b) => b.id));
    // A block somebody else deleted since stays deleted: that is their change, not this person's.
    const gone = new Set(change.from?.filter((b) => ids.has(b.id) && !carryCaret({ id: b.id, at: 0 }, b, this.blocks, BLOCKS)).map((b) => b.id));
    if (change.put && gone.size) change.put = change.put.filter((b) => !gone.has(b.id));
    return { to, change };
  }

  /**
   * Takes a step back, or makes it `again`, and puts it on the other list. `now`: the page as it is, and its answer the page
   * with that done beside the blocks. A table changed again since in the same place would have both words in one cell: its cells that were, and
   * a row or column somebody wrote in, stay as they are, a line says so, and the step is without them from then on.
   */
  #turn(step: Step, again: boolean, now = this.#opts.page()): Page {
    const { put, from } = this.#turned(step, again).change;
    const apart = (b: Block) => tableApart(from?.find((was) => was.id === b.id), b, this.#block(b.id)!);
    const isTwice = (b: Block) => !same(apart(b), b) || edited(this.blocks, { put: [b], from }).length > this.blocks.length;
    const twice = put?.filter((b) => SOLIDS.includes(b.kind) && this.#block(b.id) && isTwice(b));
    if (twice?.length) {
      const some = twice.map(apart).filter((b) => !isTwice(b));
      step = unread(step, { put: twice.filter((b) => !some.some((one) => one.id === b.id)) });
      const side = again ? "after" : "before";
      step = { ...step, [side]: { ...step[side], blocks: step[side].blocks.map((b) => some.find((one) => one.id === b.id) ?? b) } };
      this.#opts.onProblem(new Error("What was changed again since stays as it is."));
    }
    if (step.made && !this.#undone.delete(step.made)) this.#undone.add(step.made);
    const { to, change } = this.#turned(step, again);
    const moving: Placement[] = [];
    if (change.place) {
      const target = to.blocks.map((b) => b.id);
      const present = this.blocks.map((b) => b.id);
      change.place = placeStep(target, present, change.place).filter((p) => {
        if (!p.move) return true;
        const move = this.#block(p.id) && step.moves.find((m) => m.id === p.id);
        if (!move) return false;
        const place = this.#moves.back(move, this.#opts.moved(p.id), p.after);
        if (!place) return false;
        moving.push(place);
        return true;
      });
      if (!change.place.length) delete change.place;
    }
    const next = edited(this.blocks, change);
    if (Object.keys(change).length || step.page) (again ? this.#undo : this.#redo).push(step);
    const words = step.words;
    if (Object.keys(change).length) this.#rebuild(next, carrySel(to, next) ?? this.#carried(next), { tag: UNDOING, words: words && !again ? { from: words.to, to: words.from } : words, moving });
    if (step.page) {
      const back = again ? turned(step.page.before, step.page.after, now) : turned(step.page.after, step.page.before, now, step.page.over);
      if (Object.keys(back).length) {
        this.#opts.onChange(back, now);
        now = structuredClone(now);
        apply(now, back);
      }
    }
    return now;
  }

  /** A change to the words of every block that is picked whole. They stay picked. */
  #whole(change: (runs: Run[]) => Run[]) {
    if (!this.#editable) return;
    const chosen = new Set(this.picks);
    this.#rebuild(this.blocks.map((b) => (chosen.has(b.id) && worded(b) ? withRuns(b, change(runsOf(b))) : b)));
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
    const chosen = new Set(ids);
    const next = this.blocks.map((b) => (chosen.has(b.id) && b.kind === "callout" && !sameLook(b, { ...lookOf(b), ...change }) ? made(b.id, b.kind, runsOf(b), { ...b, ...change }) : b));
    if (next.some((b, i) => b !== this.blocks[i])) this.#rebuild(next, this.picks.length ? undefined : this.#sel());
  }

  /** Makes what is selected a link to `href`, or with none takes its link off. With nothing selected, it is the link the caret is in. */
  link(href: string | undefined) {
    if (this.picks.length) return this.#whole((runs) => runs.map(({ href: _, ...run }) => (href ? { ...run, href } : run)));
    this.#act(() => $toggleLink(href ?? null, href ? linked(href) : undefined));
  }

  /** Puts words that link somewhere where the caret is, or in place of what is selected: a link to a page, under its name. In a line of its own where somebody took the caret's away meanwhile, or made it one that holds no links. */
  linkTo(href: string, words: string) {
    if (!this.#editable) return;
    const b = this.#sel() && this.#block(this.#sel()!.focus.id);
    if (!this.#gap && b && !worded(b)) this.#gap = { after: b.id };
    if (this.#gap) return this.#fillGap([{ text: words, marks: 0, href }]);
    this.#act(() => {
      const s = $getSelection();
      if ($isRangeSelection(s)) s.insertNodes([$createLinkNode(href, linked(href)).append($createTextNode(words))]);
    });
  }

  /** Makes the blocks (those selected, unless named) a kind. `toggle`: back to text if they all are that already. */
  turn(kind: Kind, ids = this.chosen()?.ids ?? [], toggle = false) {
    // A table, a picture or a rule has no words to become another kind: it stays as it is among those that do.
    const chosen = new Set(this.blocks.flatMap((b) => (ids.includes(b.id) && !SOLIDS.includes(b.kind) ? [b.id] : [])));
    if (!this.#editable || !chosen.size || SOLIDS.includes(kind)) return;
    const to = toggle && this.blocks.filter((b) => chosen.has(b.id) && b.kind === kind).length === chosen.size ? "text" : kind;
    // Blocks picked whole stay picked, with no caret.
    const whole = this.picks.length > 0;
    this.#rebuild(this.blocks.map((b) => (chosen.has(b.id) ? retype(b, to) : b)), whole ? undefined : (this.#sel() ?? caret(ids[0]!, 0)));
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
  move(id: string, after: string | null, seen: SawMove) {
    const b = this.#block(id);
    if (!b || id === after || !this.#editable) return;
    const rest = this.blocks.filter((one) => one !== b);
    rest.splice(after === null ? 0 : rest.findIndex((one) => one.id === after) + 1, 0, b);
    if (rest.some((one, i) => one !== this.blocks[i])) this.#rebuild(rest, undefined, { moving: [{ id, after, ...seen, move: moveId() }] });
  }

  /** Deletes these blocks. The caret goes to the end of the one before them. */
  remove(ids: string[], cutting = false) {
    const chosen = new Set(ids);
    const i = this.blocks.findIndex((b) => chosen.has(b.id));
    if (i < 0 || !this.#editable) return;
    const rest = this.blocks.filter((b) => !chosen.has(b.id));
    const near = rest[Math.max(i - 1, 0)];
    this.choose([]);
    // What is cut is often pasted next, and code would take it as letters.
    const holds = near && (cutting ? worded(near) : !SOLIDS.includes(near.kind));
    this.#rebuild(rest, holds ? caret(near.id, i ? len(near) : 0) : this.#near(rest, i));
  }

  /** The caret in the block of words nearest a place between these blocks: at the start of the next one, else the end of the one before. `up`: the one before comes first. */
  #near(blocks: Block[], i: number, up = false): Sel | undefined {
    const next = blocks.slice(i).find(worded);
    const last = blocks.slice(0, i).findLast(worded);
    const b = up ? (last ?? next) : (next ?? last);
    return b && caret(b.id, b === next ? 0 : len(b));
  }

  /** A copy of each of these blocks, together under the last of them. Copies of blocks picked whole are what is picked then. */
  duplicate(ids: string[]) {
    const chosen = new Set(ids);
    const copies = this.blocks.filter((b) => chosen.has(b.id)).map((b) => ({ ...b, id: this.#opts.id(), ...(b.boxIds && { boxIds: b.boxIds.map(newBoxId) }) }));
    const last = copies.at(-1);
    if (!last || !this.#editable) return;
    const i = this.blocks.map((b) => chosen.has(b.id)).lastIndexOf(true);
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

  /** The keyboard leaves a table: down to the start of the next block that takes a caret, or a new line where the page ends without one; up to the end of the one before, if there is one. */
  leave(id: string, up: boolean) {
    const i = this.#index(id);
    if (i < 0 || !this.#editable) return;
    const holds = (b: Block) => !SOLIDS.includes(b.kind);
    const b = up ? this.blocks.slice(0, i).findLast(holds) : this.blocks.slice(i + 1).find(holds);
    if (b) this.into(b.id, !up);
    else if (!up) this.focus(true);
  }

  /** A new empty line at the top, with the caret in it: Enter in the title. */
  open() {
    const first = this.blocks[0]!;
    if (first.kind === "text" && !first.text) return this.focus();
    const line = made(this.#opts.id(), "text", []);
    this.#rebuild([line, ...this.blocks], caret(line.id, 0));
  }

  /** Everything on the page becomes these blocks, and what `page` names beside them, as one change of this person's, with the caret at the start. */
  fill(blocks: Loose[], page: Edit = {}) {
    if (!this.#editable || !blocks.length) return;
    const next = blocks.map((b) => ({ id: this.#opts.id(), ...b }));
    if (!this.#keeps(next, page)) return;
    this.#both(page, this.#opts.page(), () => this.#rebuild(next, SOLIDS.includes(next[0]!.kind) ? undefined : caret(next[0]!.id, 0)));
  }

  /** The caret at the end or start of a block's words, with the keyboard in the page: a press on what is drawn over the block. */
  into(id: string, start = false) {
    const b = this.#block(id);
    if (!b || SOLIDS.includes(b.kind)) return;
    this.choose([]);
    this.#editor.update(() => void this.#select(caret(id, start ? 0 : len(b))), { discrete: true });
    this.#editor.focus();
  }

  /**
   * A drawn block's text and ids, set in its row as this person's change: what they type in what is drawn over it.
   * The row stays the row it was, so what draws it keeps its place and its focus. False: the page didn't take it (#check
   * said why), and what draws the row shows what it had.
   */
  write(id: string, text: string, ids: DrawnIds = {}): boolean {
    const key = this.#keys.get(id);
    if (!this.#editable || !key) return false;
    this.#editor.update(
      () => {
        const row = $getNodeByKey(key);
        if ($isTableNode(row)) row.setText(text, { guessedBoxIds: row.getIds().guessedBoxIds, ...ids });
      },
      { tag: this.#elsewhere(), discrete: true },
    );
    return this.#block(id)?.text === text;
  }

  /** An assistant's edit is being drawn and handed on (edit). */
  #assistant = false;

  /** The file's blocks as the page has them now: none while only the line to start on is shown. */
  get held(): Block[] {
    return this.#phantom ? [] : this.blocks;
  }

  /** Once no word is being composed: drawing the page breaks it off. Not for long, as its last letter stays open until the next key. */
  async composed() {
    for (let i = 0; i < 100 && this.#editor.isComposing(); i++) await new Promise((done) => setTimeout(done, 30));
  }

  /**
   * An edit from beside the words, by the person or by their assistant in an answer (`by`): drawn and handed on as a change of their own is, and theirs to
   * undo in one step, with what it changes beside the blocks (`was`: the page before). While they write in the page,
   * their caret stays in its words, and the blocks they picked whole stay picked; else what is selected is let go. The
   * assistant's is marked (flagged) until the person sees to it.
   */
  edit({ put, place, remove, from, filesFrom: over, ...page }: Edit, was: Page, by: "person" | { turn: string }) {
    if (!this.#editable) return;
    const [held, last] = [this.held.map((b) => b.id), this.#undo.at(-1)];
    const next = edited(this.held, { ...(put && { put }), ...(place && { place }), ...(remove && { remove }), ...(from && { from }) });
    const drawn = next.length !== this.held.length || next.some((b, i) => !same(b, this.held[i]));
    const picked = drawn && document.activeElement === this.#root ? this.picks : [];
    const kept = picked.filter((id) => next.some((b) => b.id === id));
    const sel = drawn ? this.#stays(next) : undefined;
    this.#assistant = by !== "person";
    const moving = (place ?? []).filter((p) => held.includes(p.id)).map(({ id, after }) => ({ id, after, ...this.#opts.moved(id) }));
    this.#both(page, was, drawn ? () => this.#rebuild(next, sel, { tag: [SKIP_SCROLL_INTO_VIEW_TAG, ...(sel ? this.#elsewhere() : [])], moving }) : undefined, over);
    this.#assistant = false;
    if (kept.length) this.choose(kept);
    const step = this.#undo.at(-1);
    if (!step || step === last) return;
    // What the person types next is a step of theirs.
    step.group = undefined;
    if (by === "person") return this.#opts.onSelect();
    step.made = {};
    step.flag = { turn: by.turn, put: [...(put ?? []), ...(place ?? [])].map((b) => b.id), gone: (remove ?? []).filter((id) => held.includes(id)).map((id) => held.slice(0, held.indexOf(id)).reverse()) };
    this.#dress();
    this.#opts.onSelect();
  }

  /** A change to the blocks (`draw`) and to what is beside them (`page`; `was`: the page before), as one step to undo. `over`: its files as the page's file has them, where `was` has what was typed in them last too. */
  #both(page: Edit, was: Page, draw?: () => void, over?: Edit["filesFrom"]) {
    const fields = Object.keys(page) as (keyof Edit & keyof Page)[];
    if (!draw && !fields.length) return;
    // A step of its own, whatever was typed in the second before it.
    const last = this.#undo.at(-1);
    if (last) last.group = undefined;
    if (draw) {
      this.choose([]);
      draw();
    }
    if (!fields.length) return;
    const step = { before: { ...Object.fromEntries(fields.map((f) => [f, was[f]])), ...(page.look && { look: Object.fromEntries(Object.keys(page.look).map((key) => [key, was.look?.[key as keyof PageLook] ?? null])) }), ...(page.files && { files: Object.fromEntries(Object.keys(page.files).map((path) => [path, was.files[path] ?? null])) }) }, after: page, over };
    const drew = this.#undo.at(-1);
    if (drew && drew !== last) drew.page = step;
    else {
      this.#undo.push({ moves: [], before: { blocks: this.blocks }, after: { blocks: this.blocks }, at: Date.now(), page: step });
      this.#redo = [];
    }
    this.#opts.onChange(page.files ? { ...page, filesFrom: over ?? filesFrom(page.files, was.files) } : page, undefined, this.#assistant);
    this.#opts.onSelect();
  }

  // Whole blocks

  /**
   * Picks these blocks whole, and lets go of the rest. While any is picked there is no caret and nothing is typed: the
   * keys are about the blocks (#pickedKey), and a press in the text or beside it lets go of them.
   */
  choose(ids: string[]) {
    const chosen = new Set(this.#editable ? ids : []);
    const next = chosen.size ? this.blocks.filter((b) => chosen.has(b.id)).map((b) => b.id) : [];
    if (next.length === this.picks.length && next.every((id, i) => id === this.picks[i])) return;
    const before = new Set(this.picks);
    for (const id of before) if (!chosen.has(id)) this.el(id)?.classList.remove("is-chosen");
    for (const id of next) if (!before.has(id)) this.el(id)?.classList.add("is-chosen");
    this.picks = next;
    if (next.length) {
      // The keys come here, with no selection for them to type at.
      this.#editor.update(() => $setSelection(null), { discrete: true });
      this.#root.focus({ preventScroll: true });
      getSelection()?.removeAllRanges();
    }
    this.#opts.onSelect();
  }

  /** Lets go of the blocks picked, with the caret at the end of the last, or the start of the first with Up; near it (#near) where it holds none. With no caret the browser would type at the page's start. Escape skips Lexical's scroll into view. */
  #letGo(key?: string) {
    const up = key === "ArrowUp";
    const b = this.#block(up ? this.picks[0]! : this.picks.at(-1)!)!;
    const sel = SOLIDS.includes(b.kind) ? this.#near(this.blocks, this.#index(b.id), up) : caret(b.id, up ? 0 : len(b));
    this.choose([]);
    this.#editor.update(() => void (sel && this.#select(sel)), { discrete: true, tag: key === "Escape" ? SKIP_SCROLL_INTO_VIEW_TAG : undefined });
    if (key !== "Escape") this.#editor.focus();
  }

  /** Backspace at a row's start, or Delete at its end, beside a table, a picture or an app: picks it, where Lexical would delete it unasked. An empty row goes first. A rule has nothing to lose, and goes at once. */
  #picksBeside(back: boolean): boolean {
    const s = $getSelection();
    const at = $isRangeSelection(s) && s.isCollapsed() ? this.#pos(s.anchor) : undefined;
    const i = at ? this.#index(at.id) : -1;
    const [b, beside] = [this.blocks[i], this.blocks[back ? i - 1 : i + 1]];
    if (!b || !beside || SOLIDS.includes(b.kind) || !SOLIDS.includes(beside.kind) || beside.kind === "divider" || at!.at !== (back ? 0 : len(b))) return false;
    if (!len(b)) this.remove([b.id]);
    this.choose([beside.id]);
    return true;
  }

  /** A key while blocks are picked. True: it was about them. A key held down since before they were picked deletes nothing: that takes a new press. */
  #pickedKey(e: KeyboardEvent): boolean {
    const ids = this.picks;
    if (e.key === "Backspace" || e.key === "Delete") return e.repeat || this.remove(ids), true;
    if (e.key === "Escape" || e.key === "Enter" || e.key === "ArrowUp" || e.key === "ArrowDown") return this.#letGo(e.key), true;
    if ((e.metaKey || e.ctrlKey) && shortcutKey(e) === "a") return this.choose(this.blocks.map((b) => b.id)), true;
    // Nothing is typed over them; the keys that copy and cut go on to their own events.
    return !(e.metaKey || e.ctrlKey) && e.key.length === 1;
  }

  // The "/" menu, and the "@" one

  /** Keeps `slash` in step: it starts as a "/" or an "@" is typed after a space or at a line's start, and lasts while the caret is after it. */
  #slashed(prev: Block[]) {
    const at = this.#at && samePos(this.#at.anchor, this.#at.focus) ? this.#at.focus : undefined;
    const b = at && this.#block(at.id);
    const text = b && !CODES.includes(b.kind) ? plain(runsOf(b)) : undefined;
    const s = this.slash;
    if (s) {
      const query = at?.id === s.id && text ? text.slice(s.from + 1, at.at) : "";
      if (!at || at.id !== s.id || at.at <= s.from || text?.[s.from] !== s.sign || !naming(s.sign, query)) this.slash = undefined;
      else s.query = query;
      // With nothing to show for it, it is still that one: "ㅎ" is on its way to "회의". Another sign takes over.
      if (!this.slash || this.#opts.offered()) return;
    }
    if (at && text && (at.at < 2 || /\s/.test(text[at.at - 2]!))) {
      const sign = text[at.at - 1];
      if (sign !== "/" && sign !== "@") return;
      // Typed just now: the block is one character longer than it was.
      const was = prev.find((one) => one.id === at.id);
      if (was !== b && plain(runsOf(was ?? START)).length === text.length - 1) this.slash = { sign, id: at.id, from: at.at - 1, query: "" };
    }
  }

  /** The "@" and what was typed after it become words, which link to a person, a day, a page or a file, and a space to go on after, on their own line. */
  tag(href: string, words: string) {
    const s = this.slash;
    const i = s ? this.#index(s.id) : -1;
    if (!s || i < 0) return;
    this.slash = undefined;
    const b = this.blocks[i]!;
    const runs = runsOf(b);
    const rest = slice(runs, s.from + 1 + s.query.length);
    const next = [...slice(runs, 0, s.from), { text: words, marks: 0, href }, ...(/^[^\S\n]/.test(plain(rest)) ? [] : [{ text: " ", marks: 0 }]), ...rest];
    this.#rebuild(this.blocks.map((one) => (one === b ? withRuns(b, next) : one)), caret(b.id, s.from + words.length + 1));
  }

  /** A block's links to `href`, as they are drawn. */
  #days(id: string, href: string): HTMLAnchorElement[] {
    return [...(this.el(id)?.querySelectorAll("a") ?? [])].filter((a) => hrefOf(a) === href);
  }

  dateAnchor() {
    if (!this.#dated) return;
    const { id, href, n, of } = this.#dated;
    const days = this.#days(id, href);
    // Somebody else may have changed, moved or removed it since the calendar opened: none is picked by guess.
    return days.length === of ? days[n] : undefined;
  }

  /** The day that was pressed becomes another one, in the look it has. */
  redate(day: string, words: string) {
    if (!this.#editable || !this.#dated) return;
    const el = this.dateAnchor();
    if (!el) return this.#opts.onProblem(new Error("The date wasn't changed, as its line changed meanwhile."));
    this.#editor.update(
      () => {
        const at = $getNearestNodeFromDOMNode(el);
        const link = $isLinkNode(at) ? at : at?.getParent();
        if (!$isLinkNode(link) || !dateOf(link.getURL())) return;
        const [first, ...rest] = link.getAllTextNodes();
        first?.setTextContent(words);
        for (const node of rest) node.remove();
        link.setURL(`date:${day}`).setRel(`date:${day}`);
        link.selectNext(0, 0);
      },
      { discrete: true },
    );
  }

  /** Ends the menu, leaving what was typed. */
  dismiss() {
    this.slash = undefined;
    this.#opts.onSelect();
  }

  /** The "/" and what was typed after it become a block of `kind`: this one if it holds nothing else, else a new one under it. With no kind they are only taken out. `text`: what the new block starts with, as plain words. Answers the id of a block that is drawn over its row (SOLIDS), which is always a new one. */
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
      // A line of its own to go on typing under it, whatever follows: the caret is there after a rule or a sandbox. A table, a grid and an example take the keyboard themselves (main.tsx).
      const { line } = this.#onward();
      blocks.splice(i, 1, ...(length(rest) ? [withRuns(b, rest)] : []), { ...made(id, kind, first), ...(kind === "grid" && { boxIds: [newBoxId()] }) }, line);
      this.#rebuild(blocks, kind === "table" || kind === "grid" || kind === "example" ? undefined : caret(line.id, 0));
      return id;
    }
    if (!length(rest)) {
      blocks[i] = made(b.id, kind, first, b);
      return void this.#rebuild(blocks, caret(b.id, 0));
    }
    blocks[i] = withRuns(b, rest);
    blocks.splice(i + 1, 0, made(id, kind, first, { indent: b.indent }));
    this.#rebuild(blocks, caret(id, 0));
  }

  /** The "/" and what was typed after it become an "@", as if it had been typed, and its menu opens. */
  mention() {
    const s = this.slash;
    const b = s && this.#block(s.id);
    if (!s || !b) return;
    const runs = runsOf(b);
    this.slash = { sign: "@", id: s.id, from: s.from, query: "" };
    this.#rebuild(this.blocks.map((one) => (one === b ? withRuns(b, [...slice(runs, 0, s.from), { text: "@", marks: 0 }, ...slice(runs, s.from + 1 + s.query.length)]) : one)), caret(b.id, s.from + 1));
  }

  /** Highlights all the words of a line, with the caret at its end; on an empty one, what is typed next. */
  highlight(id: string) {
    const b = this.#block(id);
    if (!b || !this.#editable) return;
    if (!length(runsOf(b))) return this.mark("highlight");
    this.#rebuild(this.blocks.map((one) => (one === b ? withRuns(b, runsOf(b).map((run) => ({ ...run, marks: run.marks | BIT.highlight }))) : one)), caret(id, len(b)));
  }

  /** Blocks drawn over their rows, one for each of `texts`, after the block `after` (the last, with none), or in its place where it is an empty line, and the caret on the words after them: a new line, where none follow. */
  insert(kind: Drawn, texts: string[], after?: string) {
    if (!this.#editable) return;
    const i = after ? this.#index(after) : -1;
    const at = i < 0 ? this.blocks.length - 1 : i;
    const empty = this.blocks[at]!.kind === "text" && !this.blocks[at]!.text;
    const on = this.#onward(this.blocks[at + 1]);
    const put = texts.map((text) => made(this.#opts.id(), kind, [{ text, marks: 0 }]));
    this.#rebuild([...this.blocks.slice(0, empty ? at : at + 1), ...put, ...(on.fresh ? [on.line] : []), ...this.blocks.slice(at + 1)], caret(on.line.id, 0));
  }

  /**
   * The line to go on typing on after a block that holds no caret (a rule, a table, a picture): the block that follows
   * it (`next`), where that holds one, else a new empty line (`fresh`), which goes right after the block.
   */
  #onward(next?: Block): { line: Block; fresh: boolean } {
    return next && !SOLIDS.includes(next.kind) ? { line: next, fresh: false } : { line: made(this.#opts.id(), "text", []), fresh: true };
  }

  // What the browser tells

  #key(e: KeyboardEvent) {
    const take = (act?: () => unknown) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      act?.();
    };
    const does = this.#gap && this.#editable ? gapKey(e) : undefined;
    if (does === "nothing") return take();
    if (does) this.#fillGap();
    if (composing(e)) return;
    if (this.#opts.onKey(e)) return take();
    // Esc ends a hidden "/" or "@" too, and is still the page's.
    if (this.slash && escapes(e)) this.dismiss();
    // A word is still being finished (macOS): its keys are the browser's.
    if (this.#editor.isComposing()) return;
    if (!this.#editable) return;
    if (this.picks.length) return this.#pickedKey(e) ? take() : undefined;
    const mod = e.metaKey || e.ctrlKey;
    const key = shortcutKey(e);
    if (mod && e.altKey && /^Digit[0-3]$/.test(e.code)) return take(() => this.turn((["text", "h1", "h2", "h3"] as const)[Number(e.code.slice(5))]!));
    // What a press turns on and off goes once for a key that is held.
    const once = (act: () => unknown) => take(e.repeat ? undefined : act);
    if (mod && e.shiftKey && /^Digit[789]$/.test(e.code)) return once(() => this.turn(({ 7: "number", 8: "bullet", 9: "todo" } as const)[e.code.slice(5) as "7"]!, undefined, true));
    if (mod && !e.altKey) {
      if (key === "z") return take(() => this.undo(e.shiftKey));
      if (key === "y" && !e.shiftKey) return take(() => this.undo(true));
      if (key === "e" && !e.shiftKey) return once(() => this.mark("code"));
      if (key === "x" && e.shiftKey) return once(() => this.mark("strike"));
      if (key === "h" && e.shiftKey) return once(() => this.mark("highlight"));
      // Lexical hears the first press of these itself.
      if (e.repeat && !e.shiftKey && ["b", "i", "u"].includes(key)) return take();
      if (key === "k" && !e.shiftKey) return take(() => this.#opts.onLink());
      if (key === "enter") {
        const todo = this.chosen()?.ids.find((id) => this.#block(id)?.kind === "todo");
        if (todo) return take(() => e.repeat || this.check(todo));
      }
      return;
    }
    const at = this.#at;
    if (key === "tab" && at) {
      const sel = this.#tight(at);
      const b = this.#block(sel.focus.id);
      // In code it is two spaces, in a list it sets the row in. Anywhere else it is the keyboard's way out of the page.
      if (b && CODES.includes(b.kind) && sel.anchor.id === b.id) return take(() => this.#indent(b, sel, e.shiftKey));
      if (b && LISTS.includes(b.kind))
        return take(() =>
          this.#editor.update(() => {
            if (sel !== at && !this.#select(sel)) return;
            this.#editor.dispatchCommand(e.shiftKey ? OUTDENT_CONTENT_COMMAND : INDENT_CONTENT_COMMAND, undefined);
          }),
        );
      return;
    }
    const b = at && this.#block(at.focus.id);
    if (!at || !b) return;
    const first = samePos(at.anchor, at.focus) && !this.#index(b.id);
    if (key === "arrowup" && !e.shiftKey && first) {
      const line = this.rect();
      const top = this.el(b.id)?.getBoundingClientRect().top ?? 0;
      if (!line || line.top - top < line.height) take(() => this.#opts.onTop());
    }
    // Backspace at the very start of a page that starts with plain text goes up to the title.
    if (key === "backspace" && first && !at.focus.at && b.kind === "text") take(() => this.#opts.onTop());
  }

  /** Two spaces at the caret in code, or before each line selected, whose words stay. `out` takes them off those lines. */
  #indent(b: Block, sel: Sel, out: boolean) {
    const { from, to, collapsed } = this.#range(sel);
    if (collapsed && !out) return this.#editor.update(() => void $getSelection()?.insertText("  "));
    const text = plain(runsOf(b));
    const start = text.slice(0, from.at).lastIndexOf("\n") + 1;
    // Not the line it only ends at the start of.
    const end = text.indexOf("\n", collapsed ? to.at : to.at - 1);
    const lines = text.slice(start, end < 0 ? text.length : end);
    const now = out ? lines.replace(/^ {1,2}/gm, "") : lines.replace(/^(?=.)/gm, "  ");
    if (now === lines) return;
    const last = { id: b.id, at: Math.max(start, to.at + now.length - lines.length) };
    const next = withRuns(b, [{ text: text.slice(0, start) + now + text.slice(start + lines.length), marks: 0 }]);
    this.#rebuild(this.blocks.map((one) => (one === b ? next : one)), { anchor: collapsed ? last : { id: b.id, at: start }, focus: last });
  }

  /**
   * Where a paste or a drop goes: the place its command's own selection is, never one remembered, in the page's
   * blocks as the tree has them at that moment (a drag within the page has taken its words out by then, and nothing
   * has read that yet). `from` and `to` count in the words of blocks `i` and `j`; a block that holds no words (a rule,
   * a table) is 1 long, so the place is before it or after it. Asked before what is pasted is read: undefined is a
   * place in no row, and the paste is Lexical's, whole.
   */
  #spot(s: BaseSelection | null): Spot | undefined {
    if (!$isRangeSelection(s)) return undefined;
    const { blocks, ids } = this.#read();
    const place = (point: PointType): Pos | undefined => {
      const node = point.getNode();
      if (!$isRootNode(node)) return this.#pos(point, ids);
      // At the page's own level: before the block that is there, or after the last one.
      const child = node.getChildAtIndex(point.offset);
      const last = blocks.at(-1);
      if (!child) return last && { id: last.id, at: SOLIDS.includes(last.kind) ? 1 : len(last) };
      for (const [key, id] of ids) if (key === child.getKey() || child.isParentOf($getNodeByKey(key)!)) return { id, at: 0 };
      return undefined;
    };
    const [from, to] = (s.isBackward() ? [s.focus, s.anchor] : [s.anchor, s.focus]).map(place);
    const [i, j] = [from, to].map((pos) => blocks.findIndex((b) => b.id === pos?.id));
    if (!from || !to || i! < 0 || j! < i!) return undefined;
    return { blocks, i: i!, j: j!, from: from.at, to: i === j ? Math.max(from.at, to.at) : to.at };
  }

  /**
   * What is pasted, as blocks, put into the page's blocks at a place: the one way in for a copy made in Pages,
   * Markdown, rich text and a drop (README.md has the table). What the place selects goes. One piece of words goes
   * into the words there. Anything else cuts the block there in two at the place, each half of its kind, and stands
   * between the halves. In a list row, lines of words are rows of its kind at its level where only words and rows are
   * pasted, and list rows keep their kind and their ticks, as deep as they were counted from that row. In any other
   * block, a first line of words goes on in the block there, after its words before the place (so the block stays
   * what it is, also at its start and where it is empty), and the words after the place go on after a last line of
   * words, as lines pasted into a line do everywhere. After a block that holds no caret, the caret is
   * on the line to go on typing on (#onward). Lexical then draws what the blocks say (#rebuild): nothing is placed by
   * its rules. It places whatever it is given, at any place #spot answers but one in code.
   */
  #putIn(pasted: Loose[], { blocks, i, j, from, to }: Spot) {
    const files = pasted.filter((b) => b.kind === "media");
    if (files.length) {
      const texts = this.#opts.onPasteFiles(files.map((b) => b.text), this.#held.files);
      pasted = pasted.map((b) => (b.kind === "media" ? { ...b, text: texts.shift()! } : b));
    }
    const [b, end] = [blocks[i]!, blocks[j]!];
    // What stays around the place. A block with no words stays whole on the side it is on; code after the place keeps its rest.
    const before = [...blocks.slice(0, i), ...(!worded(b) && from ? [b] : [])];
    const kept = worded(end) ? [] : CODES.includes(end.kind) ? (i < j && to < len(end) ? [withRuns(end, slice(runsOf(end), to))] : []) : to ? [] : [end];
    const after = [...kept, ...blocks.slice(j + 1)];
    // The block whose words the place is in, and its words before and after the place.
    const host = worded(b) ? b : worded(end) ? end : undefined;
    let head = worded(b) ? slice(runsOf(b), 0, from) : [];
    let tail = worded(end) ? slice(runsOf(end), to) : [];
    const lines = pasted.map((p) => (p.kind === "text" ? runsOf(p) : undefined));
    if (host && lines.length < 2 && lines.every(Boolean)) {
      // One piece of words, into the words.
      const words = lines[0] ?? [];
      return this.#rebuild([...before, withRuns(host, [...head, ...words, ...tail]), ...after], caret(host.id, length(head) + length(words)));
    }
    const row = !!host && LISTS.includes(host.kind);
    const rows = row && pasted.every((p) => p.kind === "text" || LISTS.includes(p.kind));
    const least = Math.min(...pasted.filter((p) => LISTS.includes(p.kind)).map((p) => p.indent ?? 0));
    let put = pasted.map((p): Block => {
      const id = this.#opts.id();
      if (rows && p.kind === "text") return made(id, host!.kind, runsOf(p), { indent: host!.indent });
      if (rows) return made(id, p.kind, runsOf(p), { checked: p.checked, indent: (host!.indent ?? 0) + (p.indent ?? 0) - least, start: p.start });
      return { ...p, id };
    });
    let sel: Sel | undefined;
    // An id stays with the words it stood for. The block with the words before the place keeps its id, and the block
    // with the words after it keeps its own where they stay a block by themselves: where both are one block's, the
    // words before keep it. A block left with no words gives its id to the first block that takes its place.
    const led = length(head) > 0;
    const ending = length(tail) > 0 ? (led && i === j ? this.#opts.id() : end.id) : undefined;
    const free = host && !led && ending !== host.id ? host.id : undefined;
    // The block there stays, with the words before the place; with none and nothing joined to it, the words after it are it.
    let stays = led;
    if (host && !row) {
      // Lines of words at either end go on in the words around the place: the first in a block as the one there, also where it is empty.
      if (lines[0]) {
        head = [...head, ...lines[0]];
        put = put.slice(1);
        stays = true;
      }
      const last = lines.length > 1 ? lines.at(-1) : undefined;
      if (last && ending && put.length) {
        // At the very start all the old words stay together. With their id, a comment can find them further along the line.
        const id = i === j && to === 0 ? ending : put.at(-1)!.id;
        put[put.length - 1] = made(id, "text", [...last, ...tail]);
        sel = caret(id, length(last));
        tail = [];
      }
    }
    const first = host && stays ? [made(led ? host.id : (free ?? this.#opts.id()), host.kind, head, host)] : [];
    if (free && !first.length && put.length) put[0] = { ...put[0]!, id: free };
    const rest = host && ending && length(tail) ? [made(ending, host.kind, tail, first.length ? { ...host, start: undefined } : host)] : [];
    const last = put.at(-1) ?? first[0];
    const on = last && !SOLIDS.includes(last.kind) ? undefined : this.#onward(rest[0] ?? after[0]);
    sel ??= on ? caret(on.line.id, 0) : caret(last!.id, len(last!));
    this.#rebuild([...before, ...first, ...put, ...(on?.fresh ? [on.line] : []), ...rest, ...after], sel);
  }

  /** An address pasted alone is a link. A copy of whole blocks, several lines of plain text or one quoted line (read as Markdown, `inLines` as fromText has it) are placed as blocks. Rich text is Lexical's to read, and comes back as nodes (#pasted). */
  #paste(e: ClipboardEvent | InputEvent | KeyboardEvent, inLines = false): boolean {
    const data = e instanceof ClipboardEvent ? e.clipboardData : null;
    const s = $getSelection();
    const spot = data && this.#spot(s);
    if (!data || !spot || !$isRangeSelection(s)) return false;
    if (CODES.includes(spot.blocks[spot.i]!.kind)) return this.#intoCode(e, data);
    // A copy made here says which blocks it has. Its text is for other apps: a table of one address isn't a link, nor is an address and a divider.
    const copy = data.getData("application/x-lexical-editor");
    if ([TableNode, HorizontalRuleNode].some((node) => copy.includes(`"type":"${node.getType()}"`))) return false;
    const raw = lineBreaks(data.getData("text/plain"));
    const text = withoutBom(raw);
    const href = /^https?:\/\/\S+$/.test(text.trim()) ? newLinkOf(text.trim()) : undefined;
    if (href) {
      e.preventDefault();
      if (s.isCollapsed()) s.insertNodes([$createLinkNode(href).append($createTextNode(text.trim()))]);
      else $toggleLink(href);
      return true;
    }
    const blocks = copied(data);
    if (blocks?.length) {
      e.preventDefault();
      this.#putIn(blocks, spot);
      return true;
    }
    // A picture copied from a page is a line of Markdown, whatever comes with it.
    if (!MEDIA_LINE.test(text)) {
      if (data.types.some((type) => type !== "text/plain")) return false;
      if (!isMarkdownPaste(text)) {
        // Lexical would keep the byte order mark and start a new paragraph after a comparison's final line break.
        const line = text.replace(/\n$/, "");
        if (line === raw) return false;
        e.preventDefault();
        if (line) s.insertText(line);
        return true;
      }
    }
    let pasted: Loose[];
    try {
      // File import and paste both let fromText remove exactly one leading mark.
      pasted = fromText(raw, inLines);
    } catch (error) {
      e.preventDefault();
      this.#opts.onProblem(error);
      return true;
    }
    if (nothing(pasted)) return false;
    e.preventDefault();
    this.#putIn(pasted, spot);
    return true;
  }

  /**
   * Code takes a paste or a drop as its plain text, as it is: marks, links and blocks are none of code's. Lexical would
   * press Enter for each of its lines, and Enter on two empty ones leaves the code. One with no plain text is Lexical's
   * to read, and its words come back (#pasted).
   */
  #intoCode(e: Event, data: DataTransfer): boolean {
    const s = $getSelection();
    const spot = this.#spot(s);
    const text = data.getData("text/plain");
    if (!text || !spot || !$isRangeSelection(s) || !CODES.includes(spot.blocks[spot.i]!.kind)) return false;
    e.preventDefault();
    s.insertRawText(text);
    return true;
  }

  /**
   * What Lexical read from a paste or a drop, before it places it, and the place it names for it: placed as blocks,
   * by the one way in. Whether it is placed is settled before the nodes are read: at a place in no row they are
   * Lexical's to insert, untouched. Code takes their words alone, a line for each block.
   */
  #pasted(nodes: LexicalNode[], selection: BaseSelection): boolean {
    const spot = this.#spot(selection);
    if (!spot) return false;
    let blocks = $pasted(nodes);
    if (blocks.some((b) => b.kind === "table" && (!b.text || b.text.length > MAX.text))) {
      // All of it as its plain text then, as if there were nothing else.
      const words = this.#held.text;
      if (!words) return this.#opts.onProblem(new Error(`This table is too big for a page: ${TABLE.rows} rows, ${TABLE.columns} columns and ${MAX.text.toLocaleString("en-US")} characters at most.`)), true;
      // Pictures that would have gone in are none of its words.
      const pictures = blocks.filter((b) => b.kind === "media").length;
      if (pictures) this.#opts.onProblem(leftOut(this.#lost + pictures));
      const e = pasteOfText(words);
      return this.#paste(e, true) || this.#editor.dispatchCommand(PASTE_COMMAND, e);
    }
    const code = CODES.includes(spot.blocks[spot.i]!.kind);
    let [lost, why] = [this.#lost, undefined as unknown];
    // A picture's address becomes a file of the page.
    blocks = blocks.flatMap((b) => {
      if (b.kind !== "media" || !b.text.startsWith("data:")) return [b];
      try {
        if (!code) return [{ ...b, text: this.#opts.onPicture(b.text) }];
      } catch (e) {
        if (!(e instanceof DOMException)) why = e;
      }
      lost++;
      return [];
    });
    // Instead of what #sayLost said. Why one can't be kept is said where it is the only one.
    if (lost > this.#lost) this.#opts.onProblem((lost === 1 && why) || leftOut(lost));
    // Nothing to put in: nothing goes, what is selected neither.
    if (nothing(blocks)) return true;
    if (code) selection.insertRawText(blocks.map((b) => (b.kind === "table" ? toPlain([b]) : plain(runsOf(b)))).join("\n"));
    else this.#putIn(blocks, spot);
    return true;
  }

  /** Blocks picked whole are what is copied, whole. What is selected in the text is Lexical's to copy, but for the note of its files. */
  #copy(e: ClipboardEvent, cutting: boolean) {
    if (!e.clipboardData) return;
    const chosen = new Set(this.picks);
    const picked = this.blocks.filter((b) => chosen.has(b.id));
    const texts = picked.length
      ? picked.filter((b) => b.kind === "media").map((b) => b.text)
      : this.#editor.read(() => ($getSelection()?.getNodes() ?? []).filter($isTableNode).filter((node) => node.getKind() === "media").map((node) => node.getText()));
    if (texts.length) e.clipboardData.setData(COPIED_FILES, this.#opts.onCopyFiles(texts));
    if (!picked.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    e.clipboardData.setData("text/plain", toText(picked, true));
    e.clipboardData.setData("text/html", toHtml(picked));
    e.clipboardData.setData(COPIED, JSON.stringify(picked));
    if (cutting) this.remove(this.picks, true);
  }

  /** What is read again of the paste or drop under way: a drop's words come in an event of their own, after its data is gone. */
  #held = { text: "", files: "", html: "" };
  #hold(data: DataTransfer | null) {
    this.#held = { text: data?.getData("text/plain") ?? "", files: data?.getData(COPIED_FILES) ?? "", html: data?.getData("text/html") ?? "" };
  }
  /** How many pictures of the rich text pasted or dropped last Lexical leaves out. */
  #lost = 0;
  /** Pastes a copy with a list of Word's in it, or a drop of one, with the rows marked. */
  #fromWord(e: Event, data: DataTransfer | null): boolean {
    const html = data && markRows(data.getData("text/html"));
    if (!html) return false;
    e.preventDefault();
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/html", html);
    clipboardData.setData("text/plain", data.getData("text/plain"));
    return this.#editor.dispatchCommand(PASTE_COMMAND, pasteOf(clipboardData));
  }
  /** Counts and says them. Answers false: the rest is Lexical's to read. */
  #sayLost(): false {
    this.#lost = picturesIn(this.#held.html);
    if (this.#lost) this.#opts.onProblem(leftOut(this.#lost));
    return false;
  }

  /** Blocks picked whole leave no caret, and Chromium would paste at the page's start: a paste goes in a new line under them. */
  #under(e: ClipboardEvent) {
    if (!this.picks.length) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const line = made(this.#opts.id(), "text", []);
    let at = this.#index(this.picks.at(-1)!) + 1;
    // Rows further in than a list's first level stay under the row they are in.
    while (this.blocks[at]?.indent) at++;
    // One change, the line and what is pasted in it, so that #check can take both back.
    this.#editor.update(
      () => {
        this.#line = line.id;
        this.#build([...this.blocks.slice(0, at), line, ...this.blocks.slice(at)]);
        this.#select(caret(line.id, 0));
        this.#editor.dispatchCommand(PASTE_COMMAND, e);
      },
      { discrete: true },
    );
  }

  /**
   * Several lines that come as if they were typed (a phone keyboard's clipboard, dictation, an extension) are pasted. The
   * browser would put them in as rows of its own, which Lexical takes out again, and the words with them.
   */
  #typed(e: InputEvent) {
    const text = e.data ?? "";
    if (this.#lines && e.inputType.includes("Composition")) return void (this.#lines.text = text);
    // Typed on, with no word that it ended: that goes after them, as the browser's place for it is gone.
    const on = this.#putLines(true);
    if (e.inputType === "insertCompositionText" && /[\r\n]./s.test(text)) {
      // A word being composed can't be kept from the browser. Its lines go in when it ends.
      const at = this.#composing(e.getTargetRanges()[0]);
      if (at) this.#lines = { text, at, since: this.#begun };
      return;
    }
    // One break or two by themselves are Lexical's: a line break, and a paragraph.
    if (e.inputType !== "insertText" || (!on && (!/[\r\n]/.test(text) || /^\n\n?$/.test(text)))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // The selection may be newer than what the browser told of it.
    const at = this.picks.length ? undefined : this.#now();
    if (at) this.#editor.update(() => void this.#select(at), { discrete: true });
    this.#root.dispatchEvent(pasteOfText(text));
  }

  /** The place of the word being composed, in the page's blocks. */
  #composing(range?: StaticRange): Sel | undefined {
    return this.#editor.getEditorState().read(
      () => {
        const s = $createRangeSelection();
        if (range) s.applyDOMRange(range);
        const [anchor, focus] = range ? [this.#pos(s.anchor), this.#pos(s.focus)] : [];
        if (!anchor || !focus) return undefined;
        // The mark Lexical composes an empty line's first word after is none of its words.
        const mark = plain(runsOf(this.#block(anchor.id)!))[anchor.at - 1] === "\u200b";
        return { anchor: { ...anchor, at: anchor.at - (mark ? 1 : 0) }, focus };
      },
      { editor: this.#editor },
    );
  }

  /**
   * An extension's document.execCommand asks nothing before, and its lines are all in by the first event of it. They are read
   * there: what is between the words that stayed before them and the ones after the caret.
   */
  #found(e: InputEvent) {
    if (e.timeStamp <= this.#taken) return e.stopImmediatePropagation();
    const { focusNode: node, focusOffset } = getSelection()!;
    if (e.inputType !== "insertText" || this.#editor.isComposing() || !node) return;
    const own = (row?: Element | null) => row instanceof HTMLElement && this.el(row.dataset.id ?? "") === row;
    const row = (node instanceof Element ? node : node.parentElement)?.closest(".blk");
    const over = row?.previousElementSibling;
    if (own(row) && (own(over) || !over?.matches(".blk"))) return;
    const rows = rowsIn(this.#root);
    const k = rows.findIndex((one) => one.contains(node));
    if (k < 0) return;
    const words = wordsOf(rows[k]!).text;
    const at = offsetOf(rows[k]!, node, focusOffset);
    // A break that ends a row only holds its last line.
    const now = [...rows.slice(0, k).map((one) => wordsOf(one).text.replace(/\n$/, "")), words.slice(0, at)];
    const tail = words.slice(at).replace(/\n$/, "");
    const old = this.blocks.map((b) => (SOLIDS.includes(b.kind) ? "" : plain(runsOf(b))));
    const j = old.length - rows.length + k;
    if (!old[j]?.endsWith(tail)) return;
    const to = old[j].length - tail.length;
    let i = 0;
    while (i < Math.min(j, k) && now[i] === old[i]) i++;
    let from = 0;
    while (from < (i === j ? to : old[i]!.length) && now[i]![from] === old[i]![from]) from++;
    // Not inside a letter of two halves.
    if (/[\uD800-\uDBFF]$/.test(old[i]!.slice(0, from))) from--;
    this.#taken = performance.now();
    this.#lines = { text: now.slice(i).join("\n").slice(from), at: { anchor: { id: this.blocks[i]!.id, at: from }, focus: { id: this.blocks[j]!.id, at: to } } };
  }

  /** Pastes the lines the browser put in by itself, in one change, on the rows as they were: Lexical has done what it does with them, and no word is being composed any more. Answers whether there were any. */
  #putLines(over = !this.#editor.isComposing()): boolean {
    if (!this.#lines || !over) return false;
    let { text, at, since = Infinity } = this.#lines;
    this.#lines = undefined;
    // What somebody else wrote while the word was composed is there first.
    const sel = this.#waiting && carrySel({ blocks: this.blocks, sel: at }, this.#waiting);
    if (sel) {
      this.set(this.#waiting!, true);
      at = sel;
    }
    this.#editor.update(
      () => {
        $setCompositionKey(null);
        this.#build(this.blocks);
        this.#select(at);
        if (text) this.#editor.dispatchCommand(PASTE_COMMAND, pasteOfText(text));
        else $getSelection()?.insertText("");
      },
      { discrete: true },
    );
    // What was composed before the lines is one change with them.
    const own = this.#undo.splice(this.#undo.findLastIndex((step) => step.made || step.at < since) + 1);
    const lines = own.pop();
    if (lines) this.#undo.push({ ...lines, before: own[0] ? had(own[0].before, changes(own.at(-1)!.after.blocks, lines.before.blocks, undefined)) : lines.before });
    return true;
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
    for (const word of b ? plain(runsOf(b)).matchAll(/[\p{L}\p{N}_'’-][\p{L}\p{M}\p{N}_'’\u200c\u200d-]*/gu) : []) {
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

  /** Picks the block with no text of its own that is at this height of the window, if one is. */
  pickAt(y: number) {
    const b = this.blocks.find((one) => {
      const box = SOLIDS.includes(one.kind) ? this.el(one.id)?.getBoundingClientRect() : undefined;
      return !!box && box.top <= y && y <= box.bottom;
    });
    if (b) this.choose([b.id]);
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
      const { direction, paddingInlineStart } = getComputedStyle(el);
      // How far from the side its words start on: the box is in the 28px before them.
      const at = (direction === "rtl" ? box.right - e.clientX : e.clientX - box.left) - parseFloat(paddingInlineStart);
      if (at >= 0 || at < -28) return;
      e.preventDefault();
      // The box is a little smaller while the button is down (the styles), as a checkbox is.
      el.dataset.pressing = "";
      addEventListener("mouseup", () => delete this.el(b.id)?.dataset.pressing, { once: true });
      this.check(b.id);
    }
  }

  /** A link opens for a viewer's press, and with ⌘ for who can write, whose press puts the caret. It never takes the page away. */
  #click(e: MouseEvent) {
    // A third click, and each quick one after it, takes the one block: with the start of the next one, Delete, Cut and typing would join that to it. After the browser said what it selected.
    if (e.detail >= 3 && this.#editable) setTimeout(() => {
      const sel = this.#at && this.#tight(this.#at);
      if (sel && sel !== this.#at) this.#editor.update(() => void this.#select(sel), { discrete: true });
    });
    const link = (e.target as HTMLElement).closest("a");
    if (!link) return;
    e.preventDefault();
    const href = hrefOf(link);
    const day = dateOf(href);
    if (day) {
      if (!this.#editable) return;
      const id = this.#editor.read(() => {
        const node = $getNearestNodeFromDOMNode(link);
        const row = node && this.#row(node);
        return row && this.#ids.get(row.getKey());
      });
      const days = this.#days(id!, href!);
      this.#dated = { id: id!, href: href!, n: days.indexOf(link), of: days.length };
      return this.#opts.onDate(day);
    }
    if (href && (!this.#editable || e.metaKey || e.ctrlKey)) this.#opts.onOpen(href);
  }
}
