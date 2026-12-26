// Pages' page: the file's title and blocks, live for everyone on the file. The blocks are one editable element that
// editor.ts runs; this file puts it on the page with what floats over it: the bar, whose first pill is the page's own
// (its icon and title, with the page's menu), the menu a "/" opens, the marks over
// selected words, a link's own pill, and the grip beside the block under the pointer. Over the title are the page's
// cover and icon, and the buttons that add them. A drag from the ground beside the column draws a band, which picks the
// blocks it touches whole (alto-ui/marquee). The page and its one command are
// the file's Statewire host's (backend/src/host.ts), over cloudTransport: the editor hands back what the person changed
// as an Edit, and Statewire lays the edits the file hasn't answered yet over the page it has (optimistic), so typing
// never waits. Nothing is kept here.
import "./styles.css";
import {
  Add01Icon,
  ArrowMoveDownRightIcon,
  ArrowUp02Icon,
  Cancel01Icon,
  Comment01Icon,
  CheckmarkBadge01Icon,
  CheckListIcon,
  ClipboardIcon,
  Copy01Icon,
  Delete02Icon,
  Download01Icon,
  DragDropVerticalIcon,
  File01Icon,
  FunctionIcon,
  FileAddIcon,
  Heading01Icon,
  Heading02Icon,
  Heading03Icon,
  HighlighterIcon,
  InformationCircleIcon,
  Image01Icon,
  KeyboardIcon,
  LayoutTemplateIcon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  MoreHorizontalIcon,
  Link02Icon,
  LinkSquare02Icon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  PencilEdit02Icon,
  PaintBoardIcon,
  PinIcon,
  QuoteDownIcon,
  Redo02Icon,
  Search01Icon,
  Settings01Icon,
  Share08Icon,
  SmileIcon,
  SolidLine01Icon,
  SourceCodeIcon,
  SourceCodeSquareIcon,
  SparklesIcon,
  TableIcon,
  Tag01Icon,
  TextBoldIcon,
  TextColorIcon,
  TextFontIcon,
  TextIcon,
  TextItalicIcon,
  TextStrikethroughIcon,
  TextUnderlineIcon,
  Undo02Icon,
  UserIcon,
  Unlink02Icon,
  Upload01Icon,
} from "@hugeicons/core-free-icons";
import { alto, CloudError, type AppFile, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { useAppName } from "alto-ui/app-name";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { copyText } from "alto-ui/clipboard";
import { Avatar, ChoiceField, Confirm, Dialog, Fold, Icon, IconButton, Item, keep, keys, LikeButton, Line, Menu, Panel, Pop, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Sub, Switch, Tip, Toasts, useBack, useNarrow, Waiting, type AnyIcon, type Toast } from "alto-ui/kit";
import { BACKGROUNDS, Bg } from "alto-ui/kit/bg";
import { isDark, setDark, useDark } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useMarquee } from "alto-ui/marquee";
import { Fragment, lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { StatewireClient, useStatewire, type Statewire } from "statewire";
import { addComment, apply, CODES, COMMENTS, diff, editComment, MAX, reactComment, readComment, readEdit, removeComment, resolveComment, sandboxText, SOLIDS, tableText, type Block, type CommentInput, type Edit, type Kind, type Where } from "../backend/src/doc";
import type { About, Commands, State } from "../backend/src/host";
import { GLYPHS } from "../backend/src/glyphs";
import { assistantOf } from "./assistant";
import { Chat } from "./chat";
import { filesOf, fromText, rowsOf, toDocument, toPlain, toText } from "./clip";
import { Editor } from "./editor";
import { Glyph, GLYPH, glyphOf } from "./glyphs";
import { IconPicker } from "./icon-picker";
import { Composer, Marks, offsetIn, Thread, Threads, type About as Quoted, type Writer } from "./comments";
import { Peers, whereNow, type Cursor } from "./peers";
import { Sandbox } from "./sandbox";
import { DocTable } from "./table";
import { BIT, COLORS, fromMarkdown, linkOf, pageOf, plain, type Color, type Mark } from "./inline";
import { templateBlocks, TEMPLATES, type Template } from "./templates";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** Who this page is open as, once the file has said (the page's root keeps it in step): a comment not yet answered is theirs. */
const me = { user: "" };
/** This page's edits and comments the file hasn't answered yet, made in the page as the file has it. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "edit") apply(draft, command.params[0]);
  else if (command.method === "comment") {
    try {
      addComment(draft.comments, readComment(command.params[0], draft.comments), { author: me.user, at: Date.now() });
    } catch {
      // One the file will refuse: it says why when it does.
    }
  } else if (command.method === "resolve") resolveComment(draft.comments, command.params[0].id, command.params[0].resolved);
  else if (command.method === "uncomment") removeComment(draft.comments, command.params[0].id);
  else if (command.method === "react") reactComment(draft.comments, command.params[0].id, command.params[0].reaction, me.user);
  else if (command.method === "recomment") {
    try {
      editComment(draft.comments, command.params[0].id, command.params[0].text, Date.now());
    } catch {
      // Words the file will refuse: it says why when it does.
    }
  }
}

/** The sections the menus of blocks are in, in their order, after Base's DocSlashMenu. */
const GROUPS = ["Assistant", "Pages", "Basic", "Advanced"] as const;
type Group = (typeof GROUPS)[number];
/**
 * What a block can be, as the menus name it, in the order they list it. `about`: a few words on what it is, beside its
 * name in the "/" menu. `group`: the section it is in. `find`: more words the "/" menu knows it by.
 */
const KINDS: { kind: Kind; label: string; icon: AnyIcon; about: string; group: Group; find?: string }[] = [
  { kind: "text", label: "Text", icon: TextIcon, about: "Plain writing", group: "Basic", find: "paragraph plain" },
  { kind: "h1", label: "Heading 1", icon: Heading01Icon, about: "Large section heading", group: "Basic", find: "h1 title" },
  { kind: "h2", label: "Heading 2", icon: Heading02Icon, about: "Medium section heading", group: "Basic", find: "h2" },
  { kind: "h3", label: "Heading 3", icon: Heading03Icon, about: "Small section heading", group: "Basic", find: "h3" },
  { kind: "todo", label: "To-do list", icon: CheckListIcon, about: "Tasks you can tick off", group: "Basic", find: "todo task checkbox" },
  { kind: "bullet", label: "Bulleted list", icon: LeftToRightListBulletIcon, about: "A simple list", group: "Basic", find: "ul" },
  { kind: "number", label: "Numbered list", icon: LeftToRightListNumberIcon, about: "A list in order", group: "Basic", find: "ol ordered" },
  { kind: "quote", label: "Quote", icon: QuoteDownIcon, about: "A passage set apart", group: "Basic", find: "blockquote" },
  { kind: "callout", label: "Callout", icon: InformationCircleIcon, about: "A note that stands out", group: "Basic", find: "note aside info tip" },
  { kind: "code", label: "Code", icon: SourceCodeIcon, about: "A block of code", group: "Basic", find: "pre snippet" },
  { kind: "table", label: "Table", icon: TableIcon, about: "Rows and columns", group: "Basic", find: "data grid cells" },
  { kind: "divider", label: "Divider", icon: SolidLine01Icon, about: "A line between sections", group: "Basic", find: "line rule hr" },
  { kind: "math", label: "Math", icon: FunctionIcon, about: "An equation, in LaTeX", group: "Advanced", find: "equation formula katex" },
  { kind: "sandbox", label: "Sandbox", icon: SourceCodeSquareIcon, about: "A small web app, in files, that runs", group: "Advanced", find: "html preview live run demo embed code files tree app" },
];
/** What the "/" menu offers before the blocks: things the page does. */
const DOES: { kind: "assistant" | "page" | "link" | "templates"; label: string; icon: AnyIcon; about: string; group: Group; find: string }[] = [
  { kind: "assistant", label: "Ask the assistant", icon: SparklesIcon, about: "Write or edit this page", group: "Assistant", find: "ai chat help generate" },
  { kind: "page", label: "Page", icon: FileAddIcon, about: "A new page inside this one", group: "Pages", find: "subpage new" },
  { kind: "link", label: "Link to page", icon: LinkSquare02Icon, about: "A link to one of your pages", group: "Pages", find: "mention reference" },
  { kind: "templates", label: "Templates", icon: LayoutTemplateIcon, about: "Start from a ready page", group: "Pages", find: "template start" },
];
/** A block that holds words can become any of these. */
const TURNS = KINDS.filter((k) => !SOLIDS.includes(k.kind));
/**
 * The colors to write words in and to stand them on, a row of each under its name: the first of a row is none. They
 * stay open after a press, so a color and a ground are picked in one go. `callout`: what is selected is in callouts,
 * which have a row for the color of their own ground (the color of their words and their icon are in their grip's
 * menu and on the icon itself).
 */
function Colors({ color, bg, callout, onPick }: { color?: Color; bg?: Color; callout?: { now?: Color }; onPick: (which: "color" | "bg" | "callout", name: Color | undefined) => void }) {
  const row = (which: "color" | "bg" | "callout", label: string, now: Color | undefined) => (
    <>
      <p className="menu-label">{label}</p>
      <div className="colors" role="group" aria-label={label}>
        {[undefined, ...COLORS].map((name) => {
          const said = name ? name[0]!.toUpperCase() + name.slice(1) : "Default";
          return (
            <Tip key={name ?? "none"} label={said} side="top">
              <button type="button" className="color" data-which={which === "color" ? "color" : "bg"} aria-label={`${label}: ${said}`} aria-pressed={name === now} style={name && ({ "--c": `var(--${which === "color" ? "tx" : "bg"}-${name})` } as CSSProperties)} onMouseDown={keep} onClick={() => onPick(which, name)}>
                {which === "color" && "A"}
              </button>
            </Tip>
          );
        })}
      </div>
    </>
  );
  return (
    <div className="color-pick">
      {row("color", "Text color", color)}
      {row("bg", "Background color", bg)}
      {callout && row("callout", "Callout background", callout.now)}
    </div>
  );
}

/** The kinds a block can become, as a menu's rows: a section after another, each under its name. `checked`: the kind it is now. */
const Turns = ({ checked, onTurn }: { checked?: Kind; onTurn: (kind: Kind) => void }) =>
  GROUPS.map((group, g) => {
    const kinds = TURNS.filter((k) => k.group === group);
    return (
      kinds.length > 0 && (
        <Fragment key={group}>
          {GROUPS.slice(0, g).some((before) => TURNS.some((k) => k.group === before)) && <Line />}
          <div className="menu-label">{group}</div>
          {kinds.map((k) => (
            <Item key={k.kind} icon={k.icon} checked={k.kind === checked} onSelect={() => onTurn(k.kind)}>
              {k.label}
            </Item>
          ))}
        </Fragment>
      )
    );
  });
/** What a sandbox picked from the "/" menu starts with: a page, its styles and its script, each a file, enough to see what the three do. */
const STARTER = sandboxText([
  { path: "index.html", text: `<link rel="stylesheet" href="styles.css">\n\n<h1>Hello</h1>\n<p>Change a file, and the preview follows.</p>\n<button>Pressed 0 times</button>\n\n<script src="main.js"></script>` },
  { path: "styles.css", text: `body {\n  font: 15px/1.5 system-ui;\n  padding: 8px 16px;\n}` },
  { path: "main.js", text: `let presses = 0;\nconst button = document.querySelector("button");\nbutton.onclick = () => (button.textContent = \`Pressed \${++presses} times\`);` },
]);

const MARKS: { mark: Mark; label: string; icon: AnyIcon; shortcut: string }[] = [
  { mark: "bold", label: "Bold", icon: TextBoldIcon, shortcut: "mod+b" },
  { mark: "italic", label: "Italic", icon: TextItalicIcon, shortcut: "mod+i" },
  { mark: "underline", label: "Underline", icon: TextUnderlineIcon, shortcut: "mod+u" },
  { mark: "strike", label: "Strikethrough", icon: TextStrikethroughIcon, shortcut: "mod+shift+x" },
  { mark: "code", label: "Code", icon: SourceCodeIcon, shortcut: "mod+e" },
  { mark: "highlight", label: "Highlight", icon: HighlighterIcon, shortcut: "mod+shift+h" },
];

/**
 * Everything the keyboard does on a page, for the dialog that lists it: `keys` a shortcut, `type` what is typed at a
 * line's start (then a space) or around words. The marks' and the kinds' own are read from MARKS and the editor's keys.
 */
const COMMANDS: { name: string; rows: { label: string; keys?: string; type?: string }[] }[] = [
  {
    name: "Words",
    rows: [
      { label: "Bold", keys: "mod+b", type: "**bold**" },
      { label: "Italic", keys: "mod+i", type: "*italic*" },
      { label: "Underline", keys: "mod+u" },
      { label: "Strikethrough", keys: "mod+shift+x", type: "~~struck~~" },
      { label: "Code", keys: "mod+e", type: "`code`" },
      { label: "Highlight", keys: "mod+shift+h", type: "==highlight==" },
      { label: "Link", keys: "mod+k" },
    ],
  },
  {
    name: "Blocks",
    rows: [
      { label: "Any block", type: "/" },
      { label: "Text", keys: "mod+alt+0" },
      { label: "Heading 1", keys: "mod+alt+1", type: "#" },
      { label: "Heading 2", keys: "mod+alt+2", type: "##" },
      { label: "Heading 3", keys: "mod+alt+3", type: "###" },
      { label: "Bulleted list", keys: "mod+shift+8", type: "-" },
      { label: "Numbered list", keys: "mod+shift+7", type: "1." },
      { label: "To-do list", keys: "mod+shift+9", type: "[ ]" },
      { label: "Quote", type: ">" },
      { label: "Code", type: "```" },
      { label: "Divider", type: "---" },
      { label: "Tick a to-do", keys: "mod+enter" },
      { label: "Set a list row in", keys: "Tab" },
      { label: "Set it back out", keys: "shift+Tab" },
    ],
  },
  {
    name: "Highlighted blocks",
    rows: [
      { label: "Highlight every block", keys: "mod+a" },
      { label: "Copy", keys: "mod+c" },
      { label: "Cut", keys: "mod+x" },
      { label: "Delete", keys: "delete" },
      { label: "Let go", keys: "Esc" },
    ],
  },
  {
    name: "Page",
    rows: [
      { label: "Undo", keys: "mod+z" },
      { label: "Redo", keys: "mod+shift+z" },
      { label: "Templates", type: "/templates" },
      { label: "Dark or light theme", keys: "mod+d" },
      { label: "Commands", keys: "mod+/" },
    ],
  },
];

/**
 * How this person likes a page shown, on this device. It is a view setting, so the page's own storage keeps it: a
 * browser that empties that brings back the usual look, and nothing of the page is lost.
 */
type Prefs = { size: "small" | "default" | "large"; wide: boolean; spell: boolean; glass: boolean };
const SIZES = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
] as const;
const PREFS = "pages.prefs";
function prefsKept(): Prefs {
  let kept: Partial<Prefs> = {};
  try {
    kept = JSON.parse(localStorage.getItem(PREFS) ?? "{}") as Partial<Prefs>;
  } catch {
    // Nothing kept, or nothing that can be read: the usual look.
  }
  return { size: SIZES.find((s) => s.value === kept.size)?.value ?? "default", wide: kept.wide === true, spell: kept.spell !== false, glass: kept.glass === true };
}
/**
 * The glass look, on or off: what floats over the page (its bar, panels, dialogs, menus) is see-through, with the page
 * blurred under it (the styles' [data-glass]). It is said on the document, since a dialog is drawn outside the page; and
 * as the app starts, so the skeleton has the look the page will.
 */
const glassy = (on: boolean) => document.documentElement.toggleAttribute("data-glass", on);
glassy(prefsKept().glass);
function usePrefs(): [Prefs, (change: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState(prefsKept);
  const change = (to: Partial<Prefs>) => {
    const next = { ...prefs, ...to };
    setPrefs(next);
    glassy(next.glass);
    try {
      localStorage.setItem(PREFS, JSON.stringify(next));
    } catch {
      // It holds until the page closes.
    }
  };
  return [prefs, change];
}

/**
 * A page's shape as it was the last time it was open on this device, for the skeleton it opens behind: what is over
 * its title, how wide the title is, and each block the window has room for: its kind, how many lines it takes, and how
 * far its last line goes (a hundredth of the column each), with how wide the column was (`col`), since a narrower one
 * takes more lines. It is a cache: with none kept, the skeleton is a plain page.
 */
type Shape = { cover: boolean; crumbs?: boolean; icon: boolean; adds: boolean; details?: number; title: number; col?: number; rows: { kind: Kind; indent?: number; lines: number; last: number; high?: number }[] };
const PLAIN: Shape = { cover: false, icon: false, adds: true, title: 180, rows: [100, 92, 97, 58].map((last) => ({ kind: "text", lines: 1, last })) };
const shapeKey = (file: string) => `pages.shape.${file}`;
function shapeOf(file: string): Shape {
  try {
    const kept = JSON.parse(localStorage.getItem(shapeKey(file)) ?? "null") as Shape | null;
    if (kept && Array.isArray(kept.rows) && kept.rows.every((row) => KINDS.some((k) => k.kind === row.kind))) return kept;
  } catch {
    // Nothing kept that can be read.
  }
  return PLAIN;
}
/** Reads the shape off the page as it is drawn now. `adds`: the buttons that add an icon or a cover have their row. */
function measured(sheet: HTMLElement, adds: boolean): Shape {
  // A field's words have no box to measure: the same words in the same letters, beside it for a moment.
  const title = sheet.querySelector<HTMLTextAreaElement>(".title")!;
  const words = document.createElement("span");
  words.textContent = title.value || title.placeholder;
  Object.assign(words.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre", font: getComputedStyle(title).font, letterSpacing: getComputedStyle(title).letterSpacing });
  sheet.append(words);
  const wide = Math.round(words.getBoundingClientRect().width);
  words.remove();
  const rows: Shape["rows"] = [];
  for (const el of sheet.querySelectorAll<HTMLElement>(".doc .blk")) {
    const box = el.getBoundingClientRect();
    if (box.top - sheet.getBoundingClientRect().top > innerHeight) break;
    const style = getComputedStyle(el);
    const [left, right, top, bottom] = [style.paddingLeft, style.paddingRight, style.paddingTop, style.paddingBottom].map(parseFloat) as [number, number, number, number];
    const kind = el.dataset.kind as Kind;
    const range = document.createRange();
    range.selectNodeContents(el);
    const end = [...range.getClientRects()].at(-1);
    rows.push({
      kind,
      ...(el.dataset.indent && { indent: Number(el.dataset.indent) }),
      lines: kind === "divider" ? 0 : Math.max(1, Math.round((box.height - top - bottom) / parseFloat(style.lineHeight))),
      ...(kind === "table" && { high: Math.round(box.height) }),
      last: end && !("empty" in el.dataset) ? Math.round(Math.max(4, Math.min(100, ((end.right - box.left - left) / (box.width - left - right)) * 100))) : 0,
    });
  }
  return { cover: !!sheet.querySelector(".cover"), crumbs: !!sheet.querySelector(".crumbs"), details: sheet.querySelector<HTMLElement>(".details")?.offsetHeight, icon: !!sheet.querySelector(".page-icon"), adds, title: wide, col: sheet.querySelector(".doc")!.clientWidth, rows };
}

/**
 * Which panels are open beside the page, kept on this device as its other view settings are: after a refresh, and on
 * the next page opened, they are as they were left.
 */
type Open = { left?: "pages" | "about"; side?: "settings" | "people" | "comments"; wide?: number };
/** How wide the app's info is beside the page, in what room the window has: it holds more than a column of fields. */
const WIDE = 480;
const wideIn = (width: number) => Math.round(Math.max(320, Math.min(width, 760, innerWidth - 376)));
const OPEN = "pages.open";
function openKept(): Open {
  try {
    // `listing`: how the pages' panel was kept before the left side held either of two.
    const kept = JSON.parse(localStorage.getItem(OPEN) ?? "{}") as Partial<Open> & { listing?: boolean };
    return {
      left: kept.left === "pages" || kept.left === "about" ? kept.left : kept.listing === true ? "pages" : undefined,
      side: kept.side === "settings" || kept.side === "people" || kept.side === "comments" ? kept.side : undefined,
      wide: typeof kept.wide === "number" && Number.isFinite(kept.wide) ? kept.wide : undefined,
    };
  } catch {
    return {};
  }
}

/** Hands the person a file of `text`: a link with `download`, which Alto lets an app's frame press. */
function download(name: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name.replace(/[/\\:*?"<>|]/g, "-") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const coarse = matchMedia("(pointer: coarse)");
/** Too narrow for anything beside the column (styles.css). */
const narrow = matchMedia("(max-width: 720px)");
const newId = () => `b${Math.random().toString(36).slice(2, 12)}`;

/** The wallpapers to pick a page's cover from, each a small picture of itself, and under them whether the cover flows. */
function Covers({ value, dark, motion, onPick, onMotion }: { value: string; dark: boolean; motion: boolean; onPick: (cover: string) => void; onMotion: (motion: boolean) => void }) {
  return (
    <>
    <div className="covers" role="group" aria-label="Covers">
      {Object.keys(BACKGROUNDS).map((name) => (
        <Tip key={name} label={name[0]!.toUpperCase() + name.slice(1)}>
          <button type="button" aria-label={name} aria-pressed={name === value} onClick={() => onPick(name)}>
            <Bg name={name} dark={dark} swatch />
          </button>
        </Tip>
      ))}
    </div>
    <label className="panel-switch covers-motion">
      Motion
      <Switch label="Motion" on={motion} onChange={onMotion} />
    </label>
    </>
  );
}

/** The field a link is typed in: Enter, or its button, sets it. */
function LinkForm({ href, pages, onSet }: { href?: string; pages: Listed[]; onSet: (href: string) => void }) {
  // A link to a page has no address to show: the page it goes to is marked among the pages under the field.
  const [text, setText] = useState(pageOf(href) ? "" : (href ?? ""));
  const link = linkOf(text);
  const set = (e: FormEvent) => {
    e.preventDefault();
    if (link) onSet(link);
  };
  // What is typed finds a page by its name as well: the first few that have it, or the first few of all.
  const found = pages.filter((p) => (p.title || "Untitled").toLowerCase().includes(text.trim().toLowerCase())).slice(0, 5);
  return (
    <>
      <form className="field link-field" aria-label="Link" onSubmit={set}>
        <input aria-label="Address" placeholder="Paste a link, or find a page" autoFocus autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
        <IconButton type="submit" icon={ArrowUp02Icon} label={href ? "Change link" : "Add link"} className="send" disabled={!link || link === href} />
      </form>
      {found.length > 0 && (
        <div className="link-pages" role="group" aria-label="Your pages">
          {found.map((p) => (
            <button key={p.file.actor} type="button" className="link-page" aria-pressed={pageOf(href) === p.file.actor} onClick={() => onSet(`page:${p.file.actor}`)}>
              <PageMark icon={p.icon} />
              <span>{p.title || "Untitled"}</span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * What floats over the page while `show`: it comes in (styles.css, .floats) and, a little quicker, goes the way it
 * came, showing as it goes what it showed last. `children` is asked only while it shows.
 */
function Float({ show, children }: { show: boolean; children: () => ReactNode }) {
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

/** One of the person's pages, as their list shows it: its file, and what the page says of itself (its name while it can't be asked). */
type Listed = About & { file: AppFile };
const LISTED = "pages.list";
/** The list as it was last read on this device: shown at once the next time, while it is read again. */
function listKept(): Listed[] | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(LISTED) ?? "null") as Listed[] | null;
    return Array.isArray(kept) && kept.every((p) => typeof p?.file?.address === "string") ? kept : undefined;
  } catch {
    return undefined;
  }
}
/** Pinned pages first, then the one opened or changed last. */
async function listPages(): Promise<Listed[]> {
  const files = await alto.files.list();
  const pages = await Promise.all(
    files.map(async (file): Promise<Listed> => {
      const named = { file, title: file.name, icon: "", pinned: false, parent: "" };
      if (!file.actor) return named;
      // One that can't be asked is still listed, by its file's name.
      try {
        const about = await (await alto.liveWorkers.open(file.actor)).call<About>("about");
        // Its own title, as its bar has it: one with none is Untitled there, whatever its file is called.
        return { file, ...about };
      } catch {
        return named;
      }
    }),
  );
  const at = (p: Listed) => p.file.openedAt ?? p.file.updatedAt ?? 0;
  return pages.sort((a, b) => Number(b.pinned) - Number(a.pinned) || at(b) - at(a) || a.title.localeCompare(b.title));
}

/**
 * The pages as a tree, in the order a list shows them: each page's subpages under it, a step in for each level. A page
 * whose parent isn't among them (deleted, or someone else's) stands on its own.
 */
function tree(pages: Listed[]): (Listed & { depth: number })[] {
  const ids = new Set(pages.map((p) => p.file.actor));
  const parentOf = (p: Listed) => (p.parent && p.parent !== p.file.actor && ids.has(p.parent) ? p.parent : "");
  const out: (Listed & { depth: number })[] = [];
  const seen = new Set<Listed>();
  const walk = (parent: string, depth: number) => {
    for (const p of pages) {
      if (seen.has(p) || parentOf(p) !== parent) continue;
      seen.add(p);
      out.push({ ...p, depth });
      if (p.file.actor) walk(p.file.actor, depth + 1);
    }
  };
  walk("", 0);
  // Pages that are each other's parents are under nothing that was reached: they are listed all the same.
  for (const p of pages) if (!seen.has(p)) out.push({ ...p, depth: 0 });
  return out;
}

/**
 * The person's pages for a list of them: what was listed last on this device at once, and read again whenever `reload`
 * is called (as the list is shown). `failed`: why they couldn't be read, while there are none to show.
 */
function usePages(): { pages?: Listed[]; failed?: string; reload: () => void } {
  const [pages, setPages] = useState(listKept);
  const [failed, setFailed] = useState<string>();
  const reload = useCallback(() => {
    listPages().then(
      (read) => {
        setPages(read);
        try {
          localStorage.setItem(LISTED, JSON.stringify(read));
        } catch {
          // It is read again the next time.
        }
      },
      (e: unknown) => setFailed(errorText(e)),
    );
  }, []);
  return { pages, failed, reload };
}

/** Whether a page's icon is one this page draws: an emoji, or a glyph it has (glyphs.tsx). A glyph it doesn't know is no icon. */
const drawn = (icon: string) => !!icon && (!icon.startsWith(GLYPH) || !!glyphOf(icon));
/** A page's icon as it is drawn: its emoji as itself, its glyph at `size`. */
const PageIcon = ({ icon, size }: { icon: string; size: number }) => (icon.startsWith(GLYPH) ? <Glyph name={glyphOf(icon) ?? ""} size={size} /> : icon);
/** A page's icon as it is said: its emoji, or its glyph's name. */
const iconSaid = (icon: string) => (icon.startsWith(GLYPH) ? (GLYPHS.find((g) => g.name === glyphOf(icon))?.label ?? "None") : icon);

/** A day and the time of it, as the person's own language writes them: when a page was made. */
const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * A page's tags, each a pill after Base's Badge, and for who can change them a field after them that adds one: Enter
 * or a comma adds what is typed (a comma however it comes, a paste of several too), and Backspace in the empty field
 * takes the last one off. A tag's own cross, which takes it off, shows under the pointer (styles.css).
 */
function Tags({ tags, canEdit, onChange }: { tags: string[]; canEdit: boolean; onChange: (tags: string[]) => void }) {
  const [text, setText] = useState("");
  const add = (typed = text) => {
    const next = [...tags];
    for (const tag of typed.split(",").map((t) => t.trim().slice(0, MAX.tag))) if (tag && !next.includes(tag) && next.length < MAX.tags) next.push(tag);
    if (next.length > tags.length) onChange(next);
    setText("");
  };
  return (
    <div className="tags" role="group" aria-label="Tags">
      {tags.map((tag) => (
        <span key={tag} className="tag">
          <span>{tag}</span>
          {canEdit && (
            <button type="button" aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter((t) => t !== tag))}>
              <Icon name={Cancel01Icon} size={10} />
            </button>
          )}
        </span>
      ))}
      {canEdit && tags.length < MAX.tags && (
        <label className="tag-add">
          <Icon name={Add01Icon} size={12} />
          <input
            aria-label="Add a tag"
            placeholder="Add tag"
            value={text}
            maxLength={MAX.tag}
            onChange={(e) => {
              // What comes after the last comma is still being typed: it stays in the field.
              const at = e.target.value.lastIndexOf(",");
              if (at < 0) return setText(e.target.value);
              add(e.target.value.slice(0, at));
              setText(e.target.value.slice(at + 1).trimStart());
            }}
            onBlur={() => add()}
            onKeyDown={(e) => {
              if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
              if (e.key === "Enter") (e.preventDefault(), add());
              else if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
            }}
          />
        </label>
      )}
    </div>
  );
}

/** A page's icon in a list of pages: its emoji or its glyph, or the plain page's. */
const PageMark = ({ icon }: { icon: string }) => (
  <span className="page-row-icon" aria-hidden>
    {drawn(icon) ? <PageIcon icon={icon} size={16} /> : <Icon name={File01Icon} />}
  </span>
);

/**
 * The person's pages, in the panel the app's own button opens, in the kit's sidebar rows: those pinned under their own
 * label, then all of them as a tree. A press opens one in its tab, and each has a menu of its own: pin it, add a page
 * under it, move it under another, delete it. `here`: the page this is. `onChange`: an edit to one of the pages. What
 * was listed last shows at once and is read again; with nothing kept yet, rows wait in its place.
 */
function PageList({ here, onMake, onChange, say }: { here: string; onMake: (edit: Edit) => void; onChange: (actor: string, edit: Edit) => Promise<unknown>; say: (text: string, problem?: boolean) => void }) {
  const { pages, failed, reload } = usePages();
  useEffect(reload, [reload]);
  if (!pages && failed)
    return (
      <div className="alone page-list-none" role="alert">
        <p>{failed}</p>
      </div>
    );
  const all = tree(pages ?? []);
  const problem = (e: unknown) => (e instanceof CloudError && e.code === "cancelled" ? undefined : say(errorText(e), true));
  /** A change to a page's own (its pin, the page it is under), then the list as it is after it. */
  const change = (p: Listed, edit: Edit) => void onChange(p.file.actor!, edit).then(reload, problem);
  /** A page with the pages under it: it can be moved under none of these. */
  const family = (p: Listed) => {
    const from = all.findIndex((x) => x.file.address === p.file.address);
    let to = from + 1;
    while (to < all.length && all[to]!.depth > all[from]!.depth) to++;
    return new Set(all.slice(from, to).map((x) => x.file.actor));
  };
  const menu = (p: Listed) => (
    <Menu label={p.title || "Untitled"} align="end" width={200} trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
      <Item icon={PinIcon} onSelect={() => change(p, { pinned: !p.pinned })}>
        {p.pinned ? "Unpin" : "Pin"}
      </Item>
      <Item icon={FileAddIcon} onSelect={() => onMake({ parent: p.file.actor })}>
        Add subpage
      </Item>
      <Sub icon={ArrowMoveDownRightIcon} label="Move under" width={224}>
        <Item checked={!all.some((x) => x.file.actor === p.parent)} onSelect={() => change(p, { parent: "" })}>
          No page
        </Item>
        {all
          .filter((x) => x.file.actor && !family(p).has(x.file.actor))
          .map((x) => (
            <Item key={x.file.address} media={<PageMark icon={x.icon} />} checked={x.file.actor === p.parent} onSelect={() => change(p, { parent: x.file.actor })}>
              {x.title || "Untitled"}
            </Item>
          ))}
      </Sub>
      <Line />
      {/* Alto asks the person first, saying what Delete does to that file. */}
      <Item icon={Delete02Icon} danger onSelect={() => void alto.files.delete(p.file.address, { from: p.file.name }).then(reload, problem)}>
        Delete
      </Item>
    </Menu>
  );
  const row = (p: Listed, depth: number) => (
    <div key={p.file.address} style={{ paddingLeft: depth * 16 }}>
      <SidebarItem
        icon={p.icon ? undefined : File01Icon}
        media={p.icon ? <PageMark icon={p.icon} /> : undefined}
        selected={p.file.actor === here}
        end={p.file.actor ? menu(p) : undefined}
        onClick={() => void (p.file.actor !== here && alto.files.open(p.file.address).catch(problem))}
      >
        {p.title || "Untitled"}
      </SidebarItem>
    </div>
  );
  const pinned = all.filter((p) => p.pinned);
  return (
    <SkeletonReveal
      loading={!pages}
      skeleton={
        <div className="page-rows">
          {[52, 38, 64, 44].map((width) => (
            <div key={width} className="page-wait">
              <Skeleton width={16} height={16} radius={5} />
              <Skeleton width={`${width}%`} />
            </div>
          ))}
        </div>
      }
    >
      {pinned.length > 0 && (
        <SidebarSection label="Pinned">
          <div className="page-rows">{pinned.map((p) => row(p, 0))}</div>
        </SidebarSection>
      )}
      <SidebarSection label="All pages">
        <div className="page-rows">{all.map((p) => row(p, p.depth))}</div>
      </SidebarSection>
    </SkeletonReveal>
  );
}

/**
 * A template as the page it makes, small: its icon, its name as the title, and its blocks in the page's own styles, so
 * the picture is what picking it gives. Only to look at.
 */
function TemplateLook({ template }: { template: Template }) {
  /** The number the next numbered row gets, for each depth, as the editor counts them. */
  const counts: number[] = [];
  return (
    <span className="template-look" aria-hidden>
      <span className="template-sheet">
        <span className="template-mark">{template.icon}</span>
        <span className="template-title">{template.name}</span>
        <span className="doc">
          {templateBlocks(template).map((b, i) => {
            const depth = b.indent ?? 0;
            if (b.kind === "number") {
              counts[depth] = (counts[depth] ?? 0) + 1;
              counts.length = depth + 1;
            } else counts.length = b.kind === "bullet" || b.kind === "todo" ? Math.min(counts.length, depth) : 0;
            // A table, small: its rows of cells, with no way to type in them.
            if (b.kind === "table")
              return (
                <span key={i} className="blk template-table">
                  {rowsOf(b.text).map((row, r) => (
                    <span key={r}>
                      {row.map((cell, c) => (
                        <span key={c}>{cell || "\u200b"}</span>
                      ))}
                    </span>
                  ))}
                </span>
              );
            // A sandbox, small: its page's code, as a block of code.
            if (b.kind === "sandbox")
              return (
                <span key={i} className="blk" data-kind="code">
                  {filesOf(b.text).find((f) => f.path === "index.html")?.text || "\u200b"}
                </span>
              );
            return (
              <span key={i} className="blk" data-kind={b.kind} data-indent={depth || undefined} data-checked={b.checked ? "" : undefined} data-n={b.kind === "number" ? counts[depth] : undefined}>
                {(CODES.includes(b.kind) ? b.text : plain(fromMarkdown(b.text))) || "\u200b"}
              </span>
            );
          })}
        </span>
      </span>
    </span>
  );
}

/**
 * What the app says of itself, for its own info: read from its manifest, which a fork has its own of, from the listing
 * of what it offers agents that its build writes (the manifest's alto.mcpListing), and from its DID's document, where
 * that can be read. Nothing here is typed in.
 */
type AppInfo = {
  name: string;
  description: string;
  version?: string;
  did?: string;
  extension?: string;
  /** Who a did:web names: the domain, with the path under it. */
  author?: string;
  /** Where a did:web's document is. */
  document?: string;
  /** The document as it is there now; null when nothing is at its address; undefined when it couldn't be asked for from here. */
  keys?: unknown | null;
  apis: string[];
  network: string[] | "public" | undefined;
  backend: boolean;
  agents: boolean;
  update?: string;
  tools: { name: string; description?: string }[];
  events: { name: string; description?: string }[];
  /** Alto is around the page (alto.ready() answered): it is what checks an app's keys. */
  inAlto: boolean;
  /** This copy is a development build (`alto dev`): signed with a key on this device, under a DID of its own (`devDid`), not a release. */
  dev: boolean;
  devDid?: string;
  /** The newest release the app's feed lists, as "0.0.1 (1)"; null when it lists none; undefined when it couldn't be read. */
  released?: string | null;
};
/**
 * Who Pages is, as it is published: its DID and its feed. A development build's manifest has a key's DID in their
 * place, and App info says of the app what is true of the app, whichever copy of it is running.
 */
const PUBLISHED = { did: "did:web:alto-os.com:apps:pages", feed: "https://alto-os.com/apps/pages/feed.json" };
let appInfo: Promise<AppInfo> | undefined;
const readAppInfo = () =>
  (appInfo ??= (async () => {
    type Manifest = { name?: string; description?: string; version?: string; alto?: { did?: string; build?: number; extension?: string; apis?: string[]; network?: string[] | "public"; actors?: object; mcp?: boolean; mcpListing?: string; update?: string } };
    const m = (await (await fetch("/manifest.webmanifest")).json()) as Manifest;
    const dev = !!m.alto?.did && !m.alto.did.startsWith("did:web:");
    const did = dev || !m.alto?.did ? PUBLISHED.did : m.alto.did;
    const update = m.alto?.update ?? PUBLISHED.feed;
    // did:web:<host>:<a>:<b> is the document at https://<host>/<a>/<b>/did.json (at /.well-known/did.json with no path).
    const web = did?.startsWith("did:web:") ? did.slice(8).split(":").map(decodeURIComponent) : undefined;
    const document = web && `https://${web[0]}/${web.length > 1 ? web.slice(1).join("/") : ".well-known"}/did.json`;
    const [listed, keys, inAlto, feed] = await Promise.all([
      // What it offers agents, where its listing can be read: an app with none lists nothing.
      (m.alto?.mcpListing ? fetch(`/${m.alto.mcpListing}`).then((r) => r.json(), () => ({})) : {}) as Promise<Partial<Pick<AppInfo, "tools" | "events">>>,
      document ? fetch(document).then((r) => (r.ok ? (r.json() as Promise<unknown>) : null), () => undefined) : undefined,
      alto.ready().then(() => true, () => false),
      // The releases its feed lists: the newest is the one a new copy gets.
      fetch(update)
        .then((r) => (r.ok ? (r.json() as Promise<{ versions?: { version?: string; build?: number }[] }>) : undefined))
        .catch(() => undefined),
    ]);
    const newest = [...(feed?.versions ?? [])].sort((a, b) => (b.build ?? 0) - (a.build ?? 0))[0];
    return {
      name: m.name ?? "",
      description: m.description ?? "",
      // A version of "0" is a build that was never released: it has none to show.
      version: m.version && m.version !== "0" ? `${m.version}${m.alto?.build !== undefined ? ` (${m.alto.build})` : ""}` : undefined,
      did,
      extension: m.alto?.extension,
      // As Alto says who an app is by (its publisher.ts): a domain alone is the author; Alto's own apps, at
      // alto-os.com/apps/<name>, are by alto-os.com; any other path is one of many a host may give out, so it is said whole.
      author: web && (web[0] === "alto-os.com" && web.length === 3 && web[1] === "apps" ? web[0] : web.join("/")),
      document,
      keys,
      apis: m.alto?.apis ?? [],
      network: m.alto?.network,
      backend: !!m.alto?.actors,
      agents: !!m.alto?.mcp,
      update,
      tools: listed.tools ?? [],
      events: listed.events ?? [],
      inAlto,
      dev,
      devDid: dev ? m.alto?.did : undefined,
      released: newest?.version ? `${newest.version}${newest.build !== undefined ? ` (${newest.build})` : ""}` : feed && null,
    };
  })());
/** The first sentence of what a tool or an event says of itself: the rest is for the agent that calls it. */
const lead = (text = "") => /^.*?[.:](?=\s|$)/.exec(text)?.[0].replace(/:$/, ".") ?? text;
/** What each of Alto's APIs an app may name (its manifest's alto.apis) lets it do, in a line; one not here is said by its name. */
const APIS: Record<string, [string, string]> = {
  files: ["Your files of this app", "It lists, opens and makes its own files, through Alto. It never sees another app's."],
  ai: ["A language model", "It asks one on your own key, through Alto."],
  microphone: ["The microphone", "Alto asks you before it is ever used."],
  camera: ["The camera", "Alto asks you before it is ever used."],
  install: ["Installing apps", "Alto asks you before anything is installed."],
};

const SHUT = "pages.about";
/** A part of the app's info under its name, which folds it shut and open again, as a section of the kit's sidebar does. */
function Part({ name, shut, flip, children }: { name: string; shut: string[]; flip: (name: string) => void; children: ReactNode }) {
  const id = useId();
  const open = !shut.includes(name);
  return (
    <section>
      <h4>
        <button type="button" aria-expanded={open} aria-controls={id} onClick={() => flip(name)}>
          {name}
          <Icon name="chevron-right" size={14} />
        </button>
      </h4>
      <Fold id={id} open={open}>
        <div className="about-part">{children}</div>
      </Fold>
    </section>
  );
}

/**
 * The app's own info, in the panel its icon opens, after Alto's App info: the app and who it is by at its head, then
 * what it is, who answers for it and whether Alto checked that, what it may use, where its updates come from, its DID's
 * document, and what it offers agents.
 */
function About({ onCommands, say }: { onCommands: () => void; say: (text: string, problem?: boolean) => void }) {
  const [info, setInfo] = useState<AppInfo>();
  useEffect(() => void readAppInfo().then(setInfo, () => {}), []);
  // The parts the person folded shut, by name: kept, so the panel comes back as they left it.
  const [shut, setShut] = useState<string[]>(() => {
    try {
      const kept: unknown = JSON.parse(localStorage.getItem(SHUT) ?? "[]");
      return Array.isArray(kept) ? kept.filter((name) => typeof name === "string") : [];
    } catch {
      return [];
    }
  });
  const flip = (name: string) => {
    const next = shut.includes(name) ? shut.filter((n) => n !== name) : [...shut, name];
    setShut(next);
    try {
      localStorage.setItem(SHUT, JSON.stringify(next));
    } catch {
      // They are as they are until the page closes.
    }
  };
  const open = (href: string) => void alto.openExternal(href).catch((e: unknown) => say(errorText(e), true));
  // Verified is Alto's word: it opens a did:web app only when the build is signed by a key that DID's document lists.
  // A development build is this device's own copy: what is said of the app holds for its releases, not for this copy.
  const dev = !!info?.dev;
  const verified = !!info && info.inAlto && !dev && !!info.author;
  /** This copy's version: a release's number, or what it is in its place. */
  const build = info?.version ?? (dev ? "A development build, on this device" : "Not a release");
  return (
    <SkeletonReveal
      loading={!info}
      skeleton={
        <div className="about">
          <div className="about-head">
            <Skeleton width={48} height={48} radius={12} />
            <div>
              <Skeleton width={96} height={16} />
              <Skeleton width={140} />
            </div>
          </div>
          <Skeleton width="100%" />
          <Skeleton width="86%" />
          <Skeleton width="64%" />
        </div>
      }
    >
      {info && (
        <div className="about">
          <div className="about-head">
            <img src="/icon.svg" alt="" />
            <div>
              <h3>{info.name}</h3>
              <p>
                {info.author ? `By ${info.author}` : "A development build"}
                {verified && <Icon name={CheckmarkBadge01Icon} size={14} />}
                {dev && info.author && " · development build"}
              </p>
            </div>
          </div>

          <Part name="Information" shut={shut} flip={flip}>
            <p>{info.description}</p>
            <dl>
              <dt>Version</dt>
              <dd>{build}</dd>
              {info.released && info.released !== info.version && (
                <>
                  <dt>Released</dt>
                  <dd>{info.released}</dd>
                </>
              )}
              <dt>Files</dt>
              <dd>One page a file{info.extension ? `, ending in .${info.extension}` : ""}</dd>
              <dt>Keyboard</dt>
              <dd>
                <button type="button" className="about-link" onClick={onCommands}>
                  Every command and shortcut
                </button>
              </dd>
            </dl>
          </Part>

          <Part name="Author" shut={shut} flip={flip}>
            <dl>
              <dt>By</dt>
              <dd>{info.author ?? "Nobody named: this build is signed with a key made on this device."}</dd>
              <dt>Verified</dt>
              <dd className={verified ? "about-yes" : undefined}>
                {verified
                  ? `Yes. Alto checked that this build is signed by a key ${info.author} lists.`
                  : dev
                    ? `Not this copy. It is a development build, signed with a key on this device. The released Pages is signed by a key ${info.author ?? "its author"} lists, which Alto checks as it installs it.`
                    : "Not checked here. Alto checks an app's keys as it installs it, and this page runs outside Alto."}
              </dd>
            </dl>
          </Part>

          <Part name="Permissions" shut={shut} flip={flip}>
            <ul>
              {info.apis.map((api) => (
                <li key={api}>
                  <span>{APIS[api]?.[0] ?? api}</span>
                  <small>{APIS[api]?.[1] ?? "Declared in the app's manifest."}</small>
                </li>
              ))}
              {info.backend && (
                <li>
                  <span>A backend for each file</span>
                  <small>It runs on the host that keeps the file, and holds only that file.</small>
                </li>
              )}
              {info.agents && (
                <li>
                  <span>Agents you let in</span>
                  <small>They read and change a file through the tools below, with your role in it.</small>
                </li>
              )}
              <li>
                {/* The manifest's network is what the backend may reach. Nothing holds the page, or a sandbox on it, to that. */}
                <span>{info.network === "public" ? "Any public website" : info.network?.length ? "Websites" : "No websites for its backend"}</span>
                <small>{info.network === "public" ? "Its backend can reach any public website over https." : info.network?.length ? `Its backend can reach ${info.network.join(", ")} over https.` : "The page itself is not held to that: a sandbox on it can load from the web, in your browser."}</small>
              </li>
            </ul>
          </Part>

          <Part name="Updates" shut={shut} flip={flip}>
            {info.update ? (
              <dl>
                <dt>This build</dt>
                <dd>{build}</dd>
                <dt>Newest release</dt>
                <dd>{info.released ?? (info.released === null ? "None yet" : "Couldn't be read")}</dd>
                <dt>Feed</dt>
                <dd>
                  <button type="button" className="about-link" onClick={() => open(info.update!)}>
                    {info.update.replace(/^https:\/\//, "")}
                  </button>
                </dd>
                <dt>Installed by</dt>
                <dd>Alto, which checks the feed and each build's signature.</dd>
              </dl>
            ) : (
              <p>This build names no feed: it is updated by hand.</p>
            )}
          </Part>

          <Part name="Identity" shut={shut} flip={flip}>
            <dl>
              <dt>DID</dt>
              <dd className="about-code">{info.did ?? "None"}</dd>
              {info.devDid && (
                <>
                  <dt>This copy</dt>
                  <dd className="about-code">{info.devDid}</dd>
                </>
              )}
              {info.document && (
                <>
                  <dt>did.json</dt>
                  <dd>
                    <button type="button" className="about-link" onClick={() => open(info.document!)}>
                      {info.document.replace(/^https:\/\//, "")}
                    </button>
                  </dd>
                </>
              )}
            </dl>
            {info.document &&
              (info.keys ? (
                <pre className="about-json">{JSON.stringify(info.keys, null, 2)}</pre>
              ) : (
                <p>{info.keys === null ? "Nothing is at that address yet: the app has not been published." : "It can't be read from inside the app. Alto reads it when it installs or updates the app."}</p>
              ))}
          </Part>

          {info.tools.length + info.events.length > 0 && (
            <Part name="For agents" shut={shut} flip={flip}>
              <ul>
                {[...info.tools, ...info.events].map((t) => (
                  <li key={t.name}>
                    <code>{t.name}</code>
                    <small>{lead(t.description)}</small>
                  </li>
                ))}
              </ul>
            </Part>
          )}
        </div>
      )}
    </SkeletonReveal>
  );
}

/** What draws an equation is KaTeX, a good part of the page's code and its own letters: it comes with the first equation. */
const Equation = lazy(() => import("./math"));

/**
 * A math block's equation, over the top of its block. The block's own text is its LaTeX, which shows under the
 * equation, on a card, while the caret is in it (`editing`); the rest of the time the block is only as high as the
 * equation. A press on the equation puts the caret in the LaTeX (`onEdit`). `place`: tells the block which shows now.
 */
function MathBlock({ id, tex, editing, onEdit, place }: { id: string; tex: string; editing: boolean; onEdit?: () => void; place: () => void }) {
  useLayoutEffect(place, [editing]);
  return (
    <div
      className="math"
      data-for={id}
      data-kind="math"
      data-view={editing ? "code" : "preview"}
      data-edits={onEdit ? "" : undefined}
      onMouseDown={(e) => {
        e.preventDefault();
        onEdit?.();
      }}
    >
      {tex.trim() ? (
        <Suspense fallback={<Skeleton width={160} height={20} />}>
          <Equation tex={tex} />
        </Suspense>
      ) : (
        <span className="math-empty">Empty equation</span>
      )}
    </div>
  );
}

/**
 * What is drawn over blocks: the page's sandboxes, its tables, its equations and its callouts' icons. Each lies over its block,
 * so it lasts while the editor draws its rows again: a frame goes on running, a cell keeps the keyboard. A sandbox
 * and a table each lie over the whole of their block, which is only as high as they are. They are placed
 * from where their blocks are, and tell their blocks how high they are, again whenever the page's
 * rows change or a size does. `at`: the one block the caret, or what is selected, is in. `made`: the table this person just made, which takes
 * the keyboard.
 */
function Drawn({ editor, root, blocks, at, canEdit, made, say }: { editor: Editor | undefined; root: { current: HTMLDivElement | null }; blocks: Block[]; at?: string; canEdit: boolean; made?: string; say: (text: string, problem?: boolean) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const dark = useDark();
  const place = () => {
    const base = layer.current?.getBoundingClientRect();
    if (!base) return;
    const over = [...(layer.current!.children as HTMLCollectionOf<HTMLElement>)].map((el) => ({ el, row: editor?.el(el.dataset.for!) }));
    for (const { el, row } of over) {
      el.hidden = !row;
      if (!row) continue;
      if (el.dataset.view && row.dataset.view !== el.dataset.view) row.dataset.view = el.dataset.view;
      el.style.width = `${row.offsetWidth}px`;
    }
    // A table is as high as its rows make it, at the width its block has: the block takes that height, as a sandbox's takes its card's. An equation
    // tells its block how high it is, and the block keeps that room over its LaTeX (styles.css).
    for (const { el, row } of over) {
      const high = `${el.offsetHeight}px`;
      if (row && (el.dataset.kind === "table" || el.dataset.kind === "sandbox") && row.style.height !== high) row.style.height = high;
      if (row && el.dataset.kind === "math" && row.style.getPropertyValue("--drawn") !== high) row.style.setProperty("--drawn", high);
    }
    for (const { el, row } of over) {
      if (!row) continue;
      const box = row.getBoundingClientRect();
      Object.assign(el.style, { top: `${box.top - base.top}px`, left: `${box.left - base.left}px` });
    }
  };
  useLayoutEffect(place);
  // What sizes itself: a table by its rows, an equation by what it draws.
  const tables = blocks.flatMap((b) => (b.kind === "table" || b.kind === "math" ? b.id : [])).join(" ");
  useEffect(() => {
    if (!root.current) return;
    const rows = new MutationObserver(place);
    rows.observe(root.current, { childList: true, subtree: true, characterData: true });
    const size = new ResizeObserver(place);
    size.observe(root.current);
    for (const el of layer.current!.querySelectorAll(':scope > :is([data-kind="table"], [data-kind="math"])')) size.observe(el);
    return () => (rows.disconnect(), size.disconnect());
  }, [editor, tables]);
  return (
    <div ref={layer} className="drawn">
      {blocks.map((b) =>
        b.kind === "sandbox" ? (
          <Sandbox key={b.id} id={b.id} text={b.text} canEdit={canEdit} dark={dark} place={place} onWrite={(text) => editor?.write(b.id, text)} onProblem={(text) => say(text, true)} />
        ) : b.kind === "math" ? (
          <MathBlock key={b.id} id={b.id} tex={b.text} editing={canEdit && b.id === at} onEdit={canEdit ? () => editor?.into(b.id) : undefined} place={place} />
        ) : b.kind === "callout" ? (
          <CalloutMark key={b.id} block={b} onPick={canEdit ? (icon) => editor?.look([b.id], { icon: icon || undefined }) : undefined} />
        ) : (
          b.kind === "table" && (
            <div key={b.id} className="drawn-table" data-for={b.id} data-kind="table">
              <DocTable text={b.text} canEdit={canEdit} focus={b.id === made} onWrite={(text) => editor?.write(b.id, text)} onProblem={(text) => say(text, true)} />
            </div>
          )
        ),
      )}
    </div>
  );
}

/**
 * A callout's icon, before its words: its emoji or its glyph, or with none the mark of a note, in the color of its
 * words or of its ground. For who can write it is a button that picks another, as a page's icon is picked.
 */
function CalloutMark({ block, onPick }: { block: Block; onPick?: (icon: string) => void }) {
  const icon = drawn(block.icon ?? "") ? block.icon! : "";
  const tone = block.ink ?? block.color;
  const mark = icon ? <PageIcon icon={icon} size={18} /> : <Icon name={InformationCircleIcon} size={18} />;
  return (
    <div className="drawn-mark" data-for={block.id} data-kind="callout" style={tone && { color: `var(--tx-${tone})` }}>
      {onPick ? (
        <Pop label="Callout icon" align="start" tip="Change icon" trigger={<button type="button" className="callout-icon" aria-label={icon ? `Callout icon: ${iconSaid(icon)}` : "Callout icon"}>{mark}</button>}>
          {(close) => <IconPicker value={icon} onPick={(to) => (close(), onPick(to))} />}
        </Pop>
      ) : (
        <span className="callout-icon">{mark}</span>
      )}
    </div>
  );
}

/** Someone who has the page open now: their name and picture where Alto gives them, their color among the others, and whether they are this page's own person. */
type Person = { id: string; name?: string; image?: string; color: string; write: boolean; me: boolean };
/**
 * A person's face: their picture or their initials, or a figure for as long as Alto hasn't said who they are, with a
 * dot at its foot in their color among the others.
 */
const Face = ({ person, size }: { person: Person; size: number }) => (
  <span className="face" style={{ "--color": person.color } as CSSProperties}>
    <Avatar name={person.name} image={person.image} icon={person.name || person.image ? undefined : UserIcon} size={size} />
  </span>
);

type Head = { id: string; level: number; text: string };
/**
 * The page's headings at its edge, a dash each: longer for a longer name and for a first-level heading, dark for the
 * one being read. Under the pointer, or with the keyboard in it, their names stand beside the dashes, and a press goes
 * to one.
 */
function Outline({ heads, reading, onGo }: { heads: Head[]; reading?: string; onGo: (id: string) => void }) {
  /** The heading under the pointer, on its dash or on its name: both show it. */
  const [over, setOver] = useState<string>();
  return (
    <nav className="outline" aria-label="Headings" onPointerLeave={() => setOver(undefined)}>
      {/* A dash takes the press anywhere in its row of the rail, the room between two dashes too. The names are the same buttons for the keyboard. */}
      <div className="outline-dashes" aria-hidden>
        {heads.map((h) => (
          <span key={h.id} data-on={h.id === reading || undefined} data-over={h.id === over || undefined} onPointerEnter={() => setOver(h.id)} style={{ "--w": `${Math.min(22, 10 + h.text.length * 0.45) + (h.level === 1 ? 4 : 0)}px` } as CSSProperties} onClick={() => onGo(h.id)} />
        ))}
      </div>
      <div className="outline-names">
        {heads.map((h) => (
          <button key={h.id} type="button" data-level={h.level} data-over={h.id === over || undefined} aria-current={h.id === reading || undefined} onPointerEnter={() => setOver(h.id)} onClick={() => onGo(h.id)}>
            {h.text || "Untitled"}
          </button>
        ))}
      </div>
    </nav>
  );
}

/**
 * `say`: a line for the person, about what was just done or, as a `problem`, what went wrong. `onDuplicate`, `onDelete`:
 * what the page's menu does with the file itself. `onMake`: a new page that starts as this edit, opened in its tab.
 * `onShare`: Alto's Share sheet, which the button at the bar's end opens. `onChange`: an edit to one of the person's
 * pages, this one or another (its pin, the page it is under). `people`: who has the page open now, this
 * person first.
 */
function Sheet({ file, state, canEdit, people, cursors, onWhere, author, who, self, send, onComment, onResolve, onUncomment, onRecomment, onReact, say, onDuplicate, onDelete, onMake, onChange, onShare, editor: held }: { file: string; state: State; canEdit: boolean; people: Person[]; cursors: Cursor[]; onWhere: (where: Where | undefined) => void; author?: { name?: string; image?: string; me: boolean }; who: (author: string) => Writer; self: Writer; send: (edit: Edit) => void; onComment: (comment: CommentInput) => void; onResolve: (id: string, resolved: boolean) => void; onUncomment: (id: string) => void; onRecomment: (id: string, text: string) => void; onReact: (id: string, reaction: string) => void; say: (text: string, problem?: boolean) => void; onDuplicate: () => void; onDelete: () => void; onMake: (edit: Edit) => void; onChange: (actor: string, edit: Edit) => Promise<unknown>; onShare: () => void; editor: { current: Editor | undefined } }) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The title as it is being typed. The file's shows once the field is left. */
  const [draft, setDraft] = useState<string>();
  /** Which row of the "/" menu the keys are on. */
  const [row, setRow] = useState(0);
  /** A popup of the marks' pill is open: the pill stays while the focus is in it. */
  const [busy, setBusy] = useState(false);
  /** The button is down in the page: the marks wait until the selection is made. */
  const [dragging, setDragging] = useState(false);
  /** The block under the pointer, and where its grip goes. */
  const [grip, setGrip] = useState<{ id: string; top: number; left: number }>();
  const [gripOpen, setGripOpen] = useState(false);
  /** A block being dragged by its grip: where it would land. */
  const [drop, setDrop] = useState<{ id: string; after: string | null; top: number; left: number; width: number }>();
  const lastBox = useRef<DOMRect>(undefined);
  const name = useAppName();
  const dark = useDark();
  /** Where the focus goes as the page's menu closes, when a row of it sent it somewhere: the title, a picker's button. */
  const next = useRef<HTMLElement>(null);
  const back = useBack();
  /** The title takes the focus with all of it selected: Rename. */
  const renaming = useRef(false);

  /** A row of the page's menu that goes on at something on the page: the page scrolls to its top, where they all are. */
  function go(to: HTMLElement | null, then?: () => void) {
    next.current = to;
    root.current!.closest(".page")!.scrollTo({ top: 0 });
    // Once the menu is gone and the focus is there.
    if (then) setTimeout(then, 150);
  }
  const picker = (what: "icon" | "cover") => document.querySelector<HTMLElement>(`.fold[data-open] [data-pick="${what}"]`);
  // The icon and the cover as they last were, to show while they fold away.
  const kept = useRef({ icon: state.icon, cover: state.cover });
  if (state.icon) kept.current.icon = state.icon;
  if (state.cover) kept.current.cover = state.cover;
  const { icon, cover } = kept.current;
  const [prefs, setPrefs] = usePrefs();
  /** The panel at the page's right: its settings, who is here, or its comments. One at a time. */
  const [side, setSide] = useState(() => openKept().side);
  /**
   * The panel at the page's left, one at a time: the person's pages, or the app's own info. It can stay open beside the
   * one at the right. In a narrow window a panel is a sheet over the page's foot, and there is room for one: opening
   * either side puts the other away.
   */
  const [left, setLeft] = useState(() => openKept().left);
  const listing = left === "pages";
  /** How wide the app's info is: as the person dragged its edge, else WIDE. `sizing`: its edge is being dragged now. */
  const [wide, setWide] = useState(() => wideIn(openKept().wide ?? WIDE));
  const [sizing, setSizing] = useState(false);
  const tight = useNarrow();
  useEffect(() => {
    try {
      localStorage.setItem(OPEN, JSON.stringify({ left, side, wide } satisfies Open));
    } catch {
      // They are as they are until the page closes.
    }
  }, [left, side, wide]);
  // Two that were open in a wide window come back in a narrow one, where there is room for one sheet: the left one stays.
  useEffect(() => {
    if (tight && left && side) setSide(undefined);
  }, [tight, left, side]);
  const show = (to: typeof side) => (setSide(to), tight && to && setLeft(undefined));
  const showLeft = (to: typeof left) => (setLeft(to), tight && to && setSide(undefined));
  /** The room the left panel takes beside the page: the kit's own width for the pages, the dragged one for the app's info. */
  const leftWidth = { "--left-width": `${left === "about" ? wide : 296}px` } as CSSProperties;
  const settings = side === "settings";
  /** The threads of comments, each by its first, and the one whose card is open on the page. A thread that is gone since has no card. */
  const firsts = state.comments.filter((c) => !c.parent);
  const [thread, setThread] = useState<string>();
  const opened = firsts.find((c) => c.id === thread);
  /** The words a new thread is being written about: what was selected when Comment was chosen. Its card is at them. */
  const [about, setAbout] = useState<Quoted>();
  /** The Comments panel's search is open. */
  const [finding, setFinding] = useState(false);
  /** Starts a comment about what is selected: the block it is in, or the first of them, its words as they read, and where in the block they begin. */
  const commentOn = () => {
    const block = blocks.find((b) => b.id === chosen?.ids[0]);
    const row = block && editor?.el(block.id);
    const selection = getSelection();
    if (!block || !row) return;
    // A table, a sandbox or a rule has no words of its own to quote: it is named.
    const picked = chosen!.whole ? (SOLIDS.includes(block.kind) ? (KINDS.find((k) => k.kind === block.kind)?.label ?? "") : CODES.includes(block.kind) ? block.text : plain(fromMarkdown(block.text))) : (selection?.toString() ?? "");
    setThread(undefined);
    setAbout({ block: block.id, quote: picked.replace(/\s+/g, " ").trim().slice(0, COMMENTS.quote), ...(!chosen!.whole && selection && { from: offsetIn(row, selection) }) });
    // The words are marked as the comment's now, in place of the selection and its bar.
    if (chosen!.whole) editor?.choose([]);
    else selection?.collapseToEnd();
  };
  /** Opens a thread's card at its words. Under a sheet of threads (a narrow window) the sheet goes, so the card is seen. */
  const openThread = useCallback(
    (id: string) => {
      setAbout(undefined);
      setThread(id);
      if (tight) setSide(undefined);
    },
    [tight],
  );
  const closeCard = useCallback(() => (setThread(undefined), setAbout(undefined)), []);
  /** The bar's Comments button, which opens their panel: a dot on it says there are threads open. */
  const commenting = <IconButton icon={Comment01Icon} label="Comments" className={firsts.some((c) => !c.resolved) ? "has-some" : undefined} on={side === "comments"} onClick={() => show(side === "comments" ? undefined : "comments")} />;
  const [commands, setCommands] = useState(false);
  /** The question before the page's blocks go. */
  const [clearing, setClearing] = useState(false);
  /** The templates' dialog: for this page (it is filled while it is empty), or for a new one whatever is on this one. */
  const [templates, setTemplates] = useState<false | "here" | "new">(false);
  /** The person's pages are shown to link to one, where the caret is. */
  const [linking, setLinking] = useState(false);
  /** Opens what a link goes to: another page in Alto, by its file, or an address in a new tab. */
  const openLink = async (href: string) => {
    const to = pageOf(href);
    // A mail link is the browser's to hand to the person's mail program.
    if (/^mailto:/i.test(href)) return void window.open(href, "_blank", "noopener,noreferrer");
    // Of web pages Alto opens only https ones. An http address is said instead, for the person to copy.
    if (!to && !/^https:/i.test(href)) return say(`Alto opens only https pages. This one is ${href.slice(0, 200)}`);
    if (!to) return void alto.openExternal(href).catch(() => {});
    if (to === file) return;
    try {
      // The list may not be read yet, or be older than the page: only the files as they are now say that it is gone.
      const there = listed.pages?.find((p) => p.file.actor === to)?.file ?? (await alto.files.list()).find((f) => f.actor === to);
      if (!there) return say("That page isn't among your pages: it was deleted, or it is someone else's.", true);
      await alto.files.open(there.address);
    } catch (e) {
      say(errorText(e), true);
    }
  };
  /** The table this person just made from the "/" menu: the keyboard starts in it. */
  const [madeTable, setMadeTable] = useState<string>();
  /** The person's pages, for the menu's Pages: read again each time the menu opens. */
  const listed = usePages();
  // A page inside another names the pages it is inside: they are read again as it opens, so the names are as they are now.
  useEffect(() => {
    if (state.parent) listed.reload();
  }, [state.parent, listed.reload]);
  /** The pages this one is inside, outermost first: its parent, that page's own, and so on, as far as the person's pages go. */
  const trail: Listed[] = [];
  for (let at = listed.pages?.find((p) => p.file.actor === state.parent); at && trail.length < 6 && !trail.includes(at) && at.file.actor !== file; at = listed.pages?.find((p) => p.file.actor === at!.parent)) trail.unshift(at);
  // From anywhere on the page, in its words too: the list of commands opens, and the theme turns to the other one.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key === "/") setCommands((open) => !open);
      else if (e.key.toLowerCase() === "d" && !e.repeat) setDark(!isDark());
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);

  const blocks = state.order.flatMap((id) => state.blocks[id] ?? []);
  const editor = held.current;
  const slash = canEdit ? editor?.slash : undefined;
  const found = slash ? [...DOES, ...KINDS].filter((k) => `${k.label} ${k.kind} ${k.find}`.toLowerCase().includes(slash.query.trim().toLowerCase())) : [];
  /** A row of the "/" menu, picked: a block of its kind, or what the page does, with the "/" taken out first. */
  const choose = (k: (typeof found)[number]) => {
    // A new table is three columns of headings over two rows, and takes the keyboard.
    if (k.kind === "table") return setMadeTable(held.current?.pick("table", tableText([["", "", ""], ["", "", ""], ["", "", ""]])));
    if (k.kind !== "templates" && k.kind !== "assistant" && k.kind !== "page" && k.kind !== "link") return void held.current?.pick(k.kind, k.kind === "sandbox" ? STARTER : "");
    held.current?.pick();
    if (k.kind === "templates") setTemplates("here");
    else if (k.kind === "link") (listed.reload(), setLinking(true));
    else if (k.kind === "assistant") assistant.set({ open: true, news: false });
    else onMake({ parent: file });
  };
  const at = Math.min(row, found.length - 1);
  /** The sections of the "/" menu that have a row now. */
  const sections = GROUPS.filter((group) => found.some((k) => k.group === group));

  // What the editor asks of the page reads the page as it is now.
  const now = { send, found, at, slash, choose, openLink };
  const latest = useRef(now);
  latest.current = now;

  useLayoutEffect(() => {
    const made = new Editor(root.current!, {
      id: newId,
      onChange: (edit) => latest.current.send(edit),
      onSelect: redraw,
      onKey(e) {
        const { found, at, slash, choose } = latest.current;
        if (!slash || !found.length || e.metaKey || e.ctrlKey || e.altKey) return false;
        if (e.key === "ArrowDown") setRow((at + 1) % found.length);
        else if (e.key === "ArrowUp") setRow((at + found.length - 1) % found.length);
        else if (e.key === "Enter" || e.key === "Tab") commitFirst(e) || choose(found[at]!);
        else if (escapes(e)) made.dismiss();
        else return false;
        return true;
      },
      onTop() {
        const field = title.current!;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      },
      onOpen: (href) => latest.current.openLink(href),
      onLink: () => document.querySelector<HTMLElement>("[data-link]")?.click(),
    });
    held.current = made;
    redraw();
    return () => made.destroy();
  }, [held]);
  // After every draw: the editor takes the file's blocks, and keeps its own where they are the same.
  useLayoutEffect(() => {
    held.current?.editable(canEdit);
    held.current?.set(blocks);
  });
  // A "/" with nothing to offer is only a "/".
  useEffect(() => {
    if (slash && !found.length) editor?.dismiss();
  });
  useEffect(() => setRow(0), [slash?.query]);
  // A grip that went with its menu open (its block was dragged, or deleted) takes the menu with it, unheard: no menu
  // is open then, or the next block's grip would never come.
  useEffect(() => {
    if (!grip) setGripOpen(false);
  }, [grip]);
  useEffect(() => {
    const up = () => setDragging(false);
    addEventListener("pointerup", up);
    addEventListener("resize", redraw);
    return () => (removeEventListener("pointerup", up), removeEventListener("resize", redraw));
  }, []);
  useEffect(() => {
    if (state.title) void alto.setTitle(state.title).catch(() => {});
  }, [state.title]);

  // The title is as high as its words: the styles size it (field-sizing), and where a browser can't, it is measured
  // here, only when its words or the window's width change. Measuring it means making it short for a moment, which
  // moves everything under it: done on every draw, a page being scrolled shook.
  const shown = draft ?? state.title;
  const [width, setWidth] = useState(innerWidth);
  useEffect(() => {
    const resized = () => setWidth(innerWidth);
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, []);
  // The page's shape is kept for its next skeleton, once it has stood still for a moment in its own letters.
  useEffect(() => {
    let still: ReturnType<typeof setTimeout> | undefined;
    let gone = false;
    void document.fonts.ready.then(() => {
      if (gone) return;
      still = setTimeout(() => {
        try {
          localStorage.setItem(shapeKey(file), JSON.stringify(measured(root.current!.closest<HTMLElement>(".sheet")!, canEdit && (!state.icon || !state.cover || !state.details))));
        } catch {
          // No room to keep it: the next skeleton is the plain one.
        }
      }, 400);
    });
    return () => ((gone = true), clearTimeout(still));
  }, [file, state, canEdit, prefs, width]);
  useLayoutEffect(() => {
    if (CSS.supports("field-sizing", "content")) return;
    const field = title.current!;
    field.style.height = "0";
    field.style.height = `${field.scrollHeight}px`;
  }, [shown, width]);

  /** A drag that starts on the ground draws a band: the blocks it touches are picked whole. */
  const band = useMarquee(
    editor?.picks ?? [],
    (ids) => held.current?.choose(ids),
    () => root.current!.querySelectorAll<HTMLElement>(".blk"),
  );

  const chosen = editor?.chosen();
  const live = editor?.rect();
  if (live) lastBox.current = live;
  const box = live ?? (busy ? lastBox.current : undefined);
  // Blocks picked whole have the pill too, once the band that picks them is drawn; a block's own menu is its grip's.
  const whole = !!chosen?.whole;
  // Where this person is in the page goes to the file as it changes, for the others' pages to draw (peers.tsx).
  const pickedWhole = whole ? chosen!.ids.join(" ") : "";
  useEffect(() => {
    const tell = () => onWhere(whereNow(root.current, pickedWhole ? pickedWhole.split(" ") : []));
    tell();
    document.addEventListener("selectionchange", tell);
    return () => document.removeEventListener("selectionchange", tell);
  }, [onWhere, pickedWhole]);
  const picked = whole ? blocks.filter((b) => chosen!.ids.includes(b.id)) : [];
  const turned = whole ? picked.filter((b) => !SOLIDS.includes(b.kind)).map((b) => b.id) : chosen?.ids;
  const worded = !whole || picked.some((b) => !CODES.includes(b.kind) && !SOLIDS.includes(b.kind));
  // While a comment is being written about the words, they are the comment's: its card stands where their bar did.
  const marking = canEdit && !!chosen && !chosen.collapsed && !!box && !slash && !dragging && !about && (whole ? !gripOpen && !band.rect : !(chosen.kind && (CODES.includes(chosen.kind) || SOLIDS.includes(chosen.kind))));
  const linked = canEdit && !!chosen?.collapsed && !!chosen.href && !!live && !slash;
  const kind = KINDS.find((k) => k.kind === chosen?.kind);

  /** Over what is selected, or under it where a finger's own menu is over it; within the window either way. */
  const over = (b: DOMRect, height: number, below = coarse.matches || b.top < 96): CSSProperties => ({
    "--x": `${b.left + b.width / 2}px`,
    top: below ? Math.min(b.bottom + 8, innerHeight - height - 8) : b.top - height - 8,
  } as CSSProperties);
  /** A pill tells the styles how wide it is, so they keep it inside the window. */
  const sized = (el: HTMLElement | null) => void el?.style.setProperty("--w", `${el.offsetWidth}px`);
  const under = (b: DOMRect, height: number, width = 240): CSSProperties => ({ left: Math.max(8, Math.min(b.left, innerWidth - width - 8)), ...(innerHeight - b.bottom > height + 16 ? { top: b.bottom + 6 } : { bottom: innerHeight - b.top + 6 }) });

  /** The block level with the pointer gets the grip, beside its first line. */
  function hover(e: ReactPointerEvent) {
    if (!canEdit || coarse.matches || narrow.matches || gripOpen || drop || e.buttons) return;
    const page = root.current!.getBoundingClientRect();
    // A table, an equation and a sandbox are drawn over their blocks: the pointer finds what is drawn, which says whose it is.
    const hit = document.elementFromPoint(page.left + 4, e.clientY);
    const over = hit?.closest<HTMLElement>("[data-for]");
    const el = over ? editor?.el(over.dataset.for!) : hit?.closest<HTMLElement>(".blk");
    if (!el?.dataset.id) return setGrip(undefined);
    const style = getComputedStyle(el);
    // A sandbox and a table have no line of their own: their grip is at the top of their card. An
    // equation's is beside its middle, or the middle of its first lines where it is a tall one.
    const drawn = { sandbox: 6, table: 6, math: Math.min(over?.offsetHeight ?? 48, 96) / 2 - 14 }[el.dataset.kind as string];
    const top = el.getBoundingClientRect().top + (drawn ?? parseFloat(style.paddingTop) + (parseFloat(style.lineHeight) - 28) / 2);
    if (grip?.id !== el.dataset.id || grip.top !== top) setGrip({ id: el.dataset.id, top, left: page.left - 30 });
  }

  /** The grip dragged: the block follows as a line where it would land, and lands there when it is let go. */
  function drag(e: ReactPointerEvent<HTMLElement>, id: string) {
    if (e.button) return;
    const from = e.clientY;
    const handle = e.currentTarget;
    let to: typeof drop;
    const move = (m: PointerEvent) => {
      if (!to && Math.abs(m.clientY - from) < 5) return;
      const page = root.current!.getBoundingClientRect();
      const all = held.current!.blocks;
      // It lands before the first block whose middle is under the pointer.
      const next = all.findIndex((b) => {
        const r = held.current!.el(b.id)!.getBoundingClientRect();
        return m.clientY < r.top + r.height / 2;
      });
      const before = next < 0 ? undefined : held.current!.el(all[next]!.id)!.getBoundingClientRect();
      to = { id, after: (next < 0 ? all.at(-1) : all[next - 1])?.id ?? null, top: before ? before.top - 1 : page.bottom + 1, left: page.left, width: page.width };
      setDrop(to);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      if (!to) return;
      // The press that ends a drag isn't one on the grip's menu.
      handle.addEventListener("click", (c) => (c.preventDefault(), c.stopPropagation()), { capture: true, once: true });
      held.current!.move(to.id, to.after);
      setDrop(undefined);
      setGrip(undefined);
    };
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  }

  const gripped = grip && blocks.find((b) => b.id === grip.id);
  /** What the page is called where a file of it is saved. */
  const named = state.title || "Untitled";
  /** Nothing is written on the page: there is nothing to clear. */
  const blank = blocks.every((b) => b.kind === "text" && !b.text);
  // The page's assistant works on the page as it is now, with what this person has selected in it.
  const assistant = assistantOf(file);
  assistant.desk = { page: state, editor, canEdit, at: chosen?.ids ?? [], caret: !!chosen?.collapsed && !chosen.whole };
  /**
   * A file of Markdown or plain text from the person's computer, as a page's writing: this page's while it is empty, or
   * a new page's (`fresh`, as the menu's New page asks). Its first heading, or its name, is the title of a page with none.
   */
  const chooser = useRef<HTMLInputElement>(null);
  const fresh = useRef(false);
  const chooseFile = (anew: boolean) => ((fresh.current = anew), chooser.current?.click());
  async function bring(picked: File | undefined) {
    if (!picked) return;
    if (picked.size > MAX.chars) return say("That file is too long for one page.");
    const made = fromText(await picked.text());
    if (!made.length) return say("That file has no writing in it.");
    const anew = fresh.current || !blank || !canEdit;
    const headed = (anew || !state.title) && made[0]!.kind === "h1" && made.length > 1;
    const title = (headed ? plain(fromMarkdown(made[0]!.text)) : picked.name.replace(/\.[^.]+$/, "")).slice(0, MAX.title);
    const written = headed ? made.slice(1) : made;
    if (anew) return onMake({ title, ...diff([], written.map((b) => ({ id: newId(), ...b }))) });
    editor?.fill(written);
    if (!state.title) send({ title });
  }
  /**
   * Starts a page from a template: a new one when that was asked for (the menu's New page), else this one while nothing is written on it (with the template's name and icon where
   * the page has none), else a new page, so what is written here stays.
   */
  function start(t: Template) {
    setTemplates(false);
    const made = templateBlocks(t);
    if (templates === "new" || !blank || !canEdit) return onMake({ title: t.name, icon: t.icon, ...diff([], made.map((b) => ({ id: newId(), ...b }))) });
    editor?.fill(made);
    send({ ...(!state.title && { title: t.name }), ...(!state.icon && { icon: t.icon }) });
  }

  // A level is counted from the page's shallowest heading: a page of second headings alone has them at the edge.
  const headed = blocks.filter((b) => b.kind === "h1" || b.kind === "h2" || b.kind === "h3");
  const shallowest = Math.min(...headed.map((b) => Number(b.kind[1])));
  /**
   * Goes to a heading the rail named, and marks it for a moment so the eye finds it: the ground of what is selected,
   * around its words (the styles' data-flash), which fades away.
   */
  const flashed = useRef<{ el: HTMLElement; timer: ReturnType<typeof setTimeout> }>(undefined);
  function goTo(id: string) {
    const el = editor?.el(id);
    if (!el) return;
    el.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    const was = flashed.current;
    if (was) (clearTimeout(was.timer), delete was.el.dataset.flash);
    // The mark is around the words, under the room a heading keeps over itself.
    el.style.setProperty("--flash-top", getComputedStyle(el).paddingTop);
    // Read between taking the mark off and putting it on, so one pressed twice is marked again from the start.
    void el.offsetWidth;
    el.dataset.flash = "";
    flashed.current = { el, timer: setTimeout(() => (delete el.dataset.flash, el.style.removeProperty("--flash-top")), 1600) };
  }
  const heads: Head[] = headed.map((b) => ({ id: b.id, level: Number(b.kind[1]) - shallowest + 1, text: plain(fromMarkdown(b.text)) }));
  /**
   * The heading being read: the last one at the top of the window or above it, or the first while none is. A page
   * scrolled to its end can bring no more of them to the top: there it is the last one in the window.
   */
  const [reading, setReading] = useState<string>();
  const read = () => {
    const page = root.current?.closest(".page");
    const line = page && page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2 ? innerHeight : 120;
    setReading(heads.filter((h) => (editor?.el(h.id)?.getBoundingClientRect().top ?? Infinity) < line).at(-1)?.id ?? heads[0]?.id);
  };
  useEffect(read);
  return (
    <>
      <main
        className="page"
        data-size={prefs.size === "default" ? undefined : prefs.size}
        data-wide={prefs.wide || undefined}
        data-panel={side}
        data-left={left}
        data-sizing={sizing || undefined}
        style={leftWidth}
        onPointerMove={hover}
        onPointerLeave={(e) => !gripOpen && !drop && !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".grip")) && setGrip(undefined)}
        onScroll={() => {
          // What floats is placed from the selection, which moved with the page; with nothing floating, nothing is drawn again.
          if (marking || linked || slash) redraw();
          if (!gripOpen) setGrip(undefined);
          read();
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest(".doc")) setDragging(true);
          else if (canEdit && (e.target === e.currentTarget || e.target === root.current!.parentElement)) band.onPointerDown(e);
        }}
        onMouseDown={(e) => {
          // A press beside the column is a press in the text nearest to it, and one under the last block a press at its end.
          if (e.target !== e.currentTarget && e.target !== root.current!.parentElement) return;
          const column = root.current!.getBoundingClientRect();
          if (e.clientY < column.top) return;
          e.preventDefault();
          if (e.clientY > column.bottom) editor?.focus(true);
          else editor?.press(e.clientX, e.clientY, e.detail);
        }}
      >
        <article className="sheet">
          {/* Each folds open as it comes and shut as it goes (the kit's Fold), so the title under them never jumps. */}
          <div className="head">
            <Fold open={!!state.cover}>
              {cover && (
                <div className="cover">
                  {/* Still, unless the person turned its motion on. */}
                  <Bg name={cover} dark={dark} motion={state.coverMotion} />
                  {canEdit && (
                    <div className="pill">
                      <Pop label="Cover" align="end" trigger={<button type="button" className="tb" data-pick="cover">Change cover</button>}>
                        {(close) => <Covers value={state.cover} dark={dark} motion={state.coverMotion} onPick={(to) => (close(), send({ cover: to }))} onMotion={(coverMotion) => send({ coverMotion })} />}
                      </Pop>
                      <IconButton icon={Delete02Icon} label="Remove cover" className="is-danger" onClick={() => send({ cover: "" })} />
                    </div>
                  )}
                </div>
              )}
            </Fold>
            <Fold open={!!state.icon}>
              {icon &&
                (canEdit ? (
                  <Pop
                    label="Icon"
                    align="start"
                    tip="Change icon"
                    trigger={
                      <button type="button" className="page-icon" aria-label={`Icon: ${iconSaid(icon)}`} data-pick="icon">
                        <span key={icon}>
                          <PageIcon icon={icon} size={44} />
                        </span>
                      </button>
                    }
                  >
                    {(close) => <IconPicker value={state.icon} onPick={(to) => (close(), send({ icon: to }))} />}
                  </Pop>
                ) : (
                  <div className="page-icon" role="img" aria-label={`Icon: ${iconSaid(icon)}`}>
                    <span key={icon}>
                      <PageIcon icon={icon} size={44} />
                    </span>
                  </div>
                ))}
            </Fold>
            <Fold open={canEdit && (!state.icon || !state.cover || !state.details)}>
              <div className="adds">
                {!state.icon && (
                  <Pop
                    label="Icon"
                    align="start"
                    trigger={
                      <button type="button" className="tb" data-pick="icon">
                        <Icon name={SmileIcon} />
                        <span>Add icon</span>
                      </button>
                    }
                  >
                    {(close) => <IconPicker value="" onPick={(to) => (close(), send({ icon: to }))} />}
                  </Pop>
                )}
                {!state.cover && (
                  <Pop
                    label="Cover"
                    align="start"
                    trigger={
                      <button type="button" className="tb" data-pick="cover">
                        <Icon name={Image01Icon} />
                        <span>Add cover</span>
                      </button>
                    }
                  >
                    {(close) => <Covers value="" dark={dark} motion={state.coverMotion} onPick={(to) => (close(), send({ cover: to }))} onMotion={(coverMotion) => send({ coverMotion })} />}
                  </Pop>
                )}
                {!state.details && (
                  <button type="button" className="tb" onClick={() => send({ details: true })}>
                    <Icon name={Tag01Icon} />
                    <span>Add details</span>
                  </button>
                )}
              </div>
            </Fold>
            {/* On a page inside another, right over its title: the pages it is inside, outermost first, each a way back to it. */}
            <Fold open={trail.length > 0}>
              {trail.length > 0 && (
                <nav className="crumbs" aria-label="Inside">
                  {trail.map((p) => (
                    <Fragment key={p.file.actor}>
                      <button type="button" className="crumb" onClick={() => void alto.files.open(p.file.address).catch((e: unknown) => say(errorText(e), true))}>
                        <PageMark icon={p.icon} />
                        <span>{p.title || "Untitled"}</span>
                      </button>
                      <span aria-hidden>/</span>
                    </Fragment>
                  ))}
                </nav>
              )}
            </Fold>
          </div>
          <textarea
            ref={title}
            className="title"
            aria-label="Title"
            placeholder="Untitled"
            spellCheck={prefs.spell}
            rows={1}
            maxLength={MAX.title}
            readOnly={!canEdit}
            value={shown}
            onChange={(e) => {
              const text = e.target.value.replace(/\s*\n\s*/g, " ");
              setDraft(text);
              send({ title: text });
            }}
            onFocus={(e) => {
              if (renaming.current) e.currentTarget.select();
              renaming.current = false;
            }}
            onBlur={() => setDraft(undefined)}
            onKeyDown={(e) => {
              if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
              const end = e.currentTarget.selectionStart === shown.length && e.currentTarget.selectionEnd === shown.length;
              if (e.key === "Enter" || (e.key === "ArrowDown" && end)) e.preventDefault();
              if (e.key === "Enter" && canEdit) editor?.open();
              else if (e.key === "Enter" || (e.key === "ArrowDown" && end)) editor?.focus();
            }}
          />
          {/* The page's details, where it shows them: who made it and when on one quiet line, and under it its tags, which are given here. */}
          <Fold open={state.details}>
            {state.details && (
              <div className="details">
                {(author || state.created > 0) && (
                  <p className="byline">
                    {author && <Avatar name={author.name} image={author.image} icon={author.name || author.image ? undefined : UserIcon} size={18} />}
                    {author && <span className="byline-who">{author.name ?? (author.me ? "You" : "Someone")}</span>}
                    {author && state.created > 0 && <span aria-hidden>·</span>}
                    {state.created > 0 && <time dateTime={new Date(state.created).toISOString()}>{WHEN.format(state.created)}</time>}
                  </p>
                )}
                <Tags tags={state.tags} canEdit={canEdit} onChange={(tags) => send({ tags })} />
                {canEdit && <IconButton icon={Cancel01Icon} label="Hide details" className="details-hide" onClick={() => send({ details: false })} />}
              </div>
            )}
          </Fold>
          {/* The other people on the page: their carets, their names and what they have selected. */}
          <Peers root={root} el={(block) => editor?.el(block)} cursors={cursors} />
          {/* The comments on the page itself: the marked words, the faces beside them, and the card of the open thread or the new comment. */}
          <Marks
            root={root}
            el={(block) => editor?.el(block)}
            threads={firsts.filter((c) => !c.resolved || c.id === opened?.id)}
            about={about}
            active={opened?.id}
            who={who}
            narrow={tight}
            onOpen={openThread}
            onClose={closeCard}
            card={
              about ? (
                canEdit && <Composer onSend={(text) => (onComment({ id: newId(), text, ...about }), setAbout(undefined))} onClose={closeCard} />
              ) : (
                opened && (
                  <Thread
                    first={opened}
                    answers={state.comments.filter((c) => c.parent === opened.id)}
                    who={who}
                    me={self}
                    canEdit={canEdit}
                    onReply={(text) => onComment({ id: newId(), text, parent: opened.id })}
                    onResolve={(resolved) => (onResolve(opened.id, resolved), resolved && setThread(undefined))}
                    onReact={onReact}
                    onEdit={onRecomment}
                    onRemove={onUncomment}
                  />
                )
              )
            }
          />
          <Drawn editor={editor} root={root} blocks={blocks} at={chosen && !chosen.whole && chosen.ids.length === 1 ? chosen.ids[0] : undefined} canEdit={canEdit} made={madeTable} say={say} />
          <div ref={root} className="doc" role="textbox" aria-multiline aria-label="Page" aria-readonly={!canEdit} spellCheck={prefs.spell} data-refocus />
          {/* An empty page, in the look of Alto's Home when empty: two ways to start, a template or a file of the person's. */}
          {blank && canEdit && (
            <div className="blank">
              <button type="button" className="outline-btn" onClick={() => setTemplates("here")}>
                Templates
              </button>
              <button type="button" className="outline-btn" onClick={() => chooseFile(false)}>
                Import
              </button>
            </div>
          )}
        </article>
      </main>
      {/* After the page, which fades under it: so its buttons are over the page, and take the presses. */}
      {heads.length > 0 && !side && (
        <Outline
          heads={heads}
          reading={reading}
          onGo={goTo}
        />
      )}
      <Chat assistant={assistant} canEdit={canEdit} blank={blank} />
      <header className="bar">
        <div className="bar-side">
          {/* The app's own mark, first in the bar: a press shows what the app is, in the panel at the left. */}
          <Tip label={`About ${name}`}>
            <button type="button" className="pill app-btn" aria-label={`About ${name}`} aria-pressed={left === "about"} onClick={() => showLeft(left === "about" ? undefined : "about")}>
              <img src="/icon.svg" alt="" />
            </button>
          </Tip>
          {/* The panel of the person's pages, at the left. Its icon says what a press does, and it is tinted while the panel is open, as a button that is on. */}
          <div className="pill">
            <IconButton swap icon={listing ? PanelLeftCloseIcon : PanelLeftOpenIcon} label={listing ? `Hide ${name}` : `Show ${name}`} on={listing} onClick={() => showLeft(listing ? undefined : "pages")} />
          </div>
          <Menu
            label="Page"
            width={220}
            refocus={() => next.current ?? back.refocus()}
            onOpenChange={(open) => {
              back.onOpenChange(open);
              if (open) (next.current = null), listed.reload();
            }}
            trigger={
              <button type="button" className="pill is-words page-name">
                <span key={state.icon} aria-hidden>
                  {drawn(state.icon) ? <PageIcon icon={state.icon} size={16} /> : <Icon name={File01Icon} />}
                </span>
                <span>{state.title || "Untitled"}</span>
                <Icon name="chevron-down" />
              </button>
            }
          >
            {/* A page of the person's own, in its own tab: blank (Alto makes it, as its New does), from a template, or from a file. */}
            <Sub icon={Add01Icon} label="New page" width={188}>
              <Item icon={File01Icon} onSelect={() => void alto.newLiveFile().catch((e: unknown) => say(errorText(e), true))}>
                Blank page
              </Item>
              <Item icon={LayoutTemplateIcon} onSelect={() => setTemplates("new")}>
                Templates
              </Item>
              <Item icon={Upload01Icon} onSelect={() => chooseFile(true)}>
                Import
              </Item>
            </Sub>
            {/* Every page of the person's, a page's subpages under it, with the ways to add to them at the foot. */}
            <Sub icon={File01Icon} label="Pages" width={248}>
              {tree(listed.pages ?? []).map((p) => (
                <Item
                  key={p.file.address}
                  media={<PageMark icon={p.icon} />}
                  checked={p.file.actor === file}
                  style={{ paddingLeft: 8 + p.depth * 20 }}
                  onSelect={() => void (p.file.actor !== file && alto.files.open(p.file.address).catch((e: unknown) => say(errorText(e), true)))}
                >
                  {p.title || "Untitled"}
                </Item>
              ))}
              {!!listed.pages?.length && <Line />}
              <Item icon={FileAddIcon} onSelect={() => onMake({ parent: file })}>
                Add subpage
              </Item>
              <Item icon={Add01Icon} onSelect={() => void alto.newLiveFile().catch((e: unknown) => say(errorText(e), true))}>
                New page
              </Item>
            </Sub>
            <Line />
            {canEdit && (
              <>
                <Item icon={PencilEdit02Icon} onSelect={() => ((renaming.current = true), go(title.current))}>
                  Rename
                </Item>
                <Item icon={SmileIcon} onSelect={() => go(picker("icon"), () => picker("icon")?.click())}>
                  {state.icon ? "Change icon" : "Add icon"}
                </Item>
                <Item icon={Image01Icon} onSelect={() => go(picker("cover"), () => picker("cover")?.click())}>
                  {state.cover ? "Change cover" : "Add cover"}
                </Item>
                <Line />
              </>
            )}
            <Item icon={Copy01Icon} onSelect={onDuplicate}>
              Duplicate
            </Item>
            <Item
              icon={ClipboardIcon}
              onSelect={() =>
                void copyText((state.title ? `# ${state.title}\n\n` : "") + toText(blocks)).then(
                  () => say("Copied as Markdown.", false),
                  (e: unknown) => say(errorText(e), true),
                )
              }
            >
              Copy as Markdown
            </Item>
            <Sub icon={Download01Icon} label="Download" width={188}>
              <Item end=".md" onSelect={() => download(`${named}.md`, "text/markdown", `# ${named}\n\n${toText(blocks)}\n`)}>
                Markdown
              </Item>
              <Item end=".html" onSelect={() => download(`${named}.html`, "text/html", toDocument(named, blocks))}>
                Web page
              </Item>
              <Item end=".txt" onSelect={() => download(`${named}.txt`, "text/plain", `${named}\n\n${toPlain(blocks)}\n`)}>
                Plain text
              </Item>
            </Sub>
            <Item icon={KeyboardIcon} shortcut="mod+/" onSelect={() => setCommands(true)}>
              Commands
            </Item>
            <Line />
            <Item icon={Delete02Icon} danger onSelect={onDelete}>
              Delete
            </Item>
          </Menu>
          {/* Taking a change back, and making it again: beside the page's name, at the side the writing starts from. */}
          {canEdit && (
            <div className="pill">
              <IconButton icon={Undo02Icon} label="Undo" shortcut="mod+z" disabled={!editor?.canUndo} onClick={() => editor?.undo()} />
              <IconButton icon={Redo02Icon} label="Redo" shortcut="mod+shift+z" disabled={!editor?.canRedo} onClick={() => editor?.undo(true)} />
            </div>
          )}
        </div>
        <div className="bar-side">
          {canEdit ? (
            <>
              {/* The kit's LikeButton with a pin, as Alto's own pin is: it fills with a pop as it is pinned. */}
              <div className="pill">
                <Tip label={state.pinned ? "Unpin" : "Pin"}>
                  <LikeButton icon={PinIcon} liked={state.pinned} label={state.pinned ? "Unpin page" : "Pin page"} onChange={(pinned) => send({ pinned })} />
                </Tip>
                {commenting}
                <IconButton icon={Settings01Icon} label="Settings" on={settings} onClick={() => show(settings ? undefined : "settings")} />
              </div>
            </>
          ) : (
            <>
              <div className="pill">
                {commenting}
                <IconButton icon={Settings01Icon} label="Settings" on={settings} onClick={() => show(settings ? undefined : "settings")} />
              </div>
              <p className="pill is-words">
                <span>View only</span>
              </p>
            </>
          )}
          {/* Who has the page open now, and Alto's Share sheet, in one pill at the bar's end. First the faces of who is
              here, this person's too, which list them in the panel beside the page; then Share, the word, or its icon
              in a narrow bar. */}
          <div className="pill share">
            {people.length > 0 && (
              <Tip label="Who is here">
                <button type="button" className="faces" aria-label={`${people.length} here`} aria-pressed={side === "people"} onClick={() => show(side === "people" ? undefined : "people")}>
                  {people.slice(0, tight ? 2 : 3).map((p) => (
                    <Face key={p.id} person={p} size={22} />
                  ))}
                  {people.length > (tight ? 2 : 3) && <small>+{people.length - (tight ? 2 : 3)}</small>}
                </button>
              </Tip>
            )}
            <Tip label="Share">
              <button type="button" className="share-word" aria-label="Share" onClick={onShare}>
                {tight ? <Icon name={Share08Icon} /> : "Share"}
              </button>
            </Tip>
          </div>
        </div>
      </header>

      <Float show={!!slash && found.length > 0 && !!live}>
        {() => (
        // After Base's DocSlashMenu: a section under its name, a hairline between two, and beside each row what it is.
        <div className="menu floats slash" role="listbox" aria-label="Insert a block" style={under(live!, Math.min(8 + found.length * 32 + sections.length * 28 + (sections.length - 1) * 9, 352), 320)} onMouseDown={(e) => e.preventDefault()}>
          {found.map((k, i) => (
            <Fragment key={k.kind}>
              {k.group !== found[i - 1]?.group && (
                <>
                  {i > 0 && <div className="slash-line" role="presentation" />}
                  <div className="slash-group" role="presentation">
                    {k.group}
                  </div>
                </>
              )}
              <div className="slash-item" role="option" aria-selected={i === at} ref={i === at ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined} onPointerMove={() => i !== at && setRow(i)} onClick={() => choose(k)}>
                <Icon name={k.icon} size={16} />
                <span>{k.label}</span>
                <small>{k.about}</small>
              </div>
            </Fragment>
          ))}
        </div>
        )}
      </Float>

      <Float show={marking}>
        {() => (
        <div ref={sized} className="pill floats marks" role="toolbar" aria-label={whole ? "Selected blocks" : "Selected text"} style={over(box!, 32)}>
          {!!turned!.length && (
          <Menu
            label="Turn into"
            tip="Turn into"
            width={188}
            onOpenChange={setBusy}
            trigger={
              <button type="button" className="tb">
                <Icon name={kind?.icon ?? TextFontIcon} />
                <span>{kind?.label ?? "Mixed"}</span>
                <Icon name="chevron-down" />
              </button>
            }
          >
            <Turns checked={chosen!.kind} onTurn={(to) => editor!.turn(to, turned)} />
          </Menu>
          )}
          {worded && (
            <>
              {!!turned!.length && <span className="pill-line" />}
              {MARKS.map((m) => (
                <IconButton key={m.mark} icon={m.icon} label={m.label} shortcut={whole ? undefined : m.shortcut} on={!!(chosen!.marks & BIT[m.mark])} onClick={() => editor!.mark(m.mark)} />
              ))}
              <Pop label="Color" side="bottom" onOpenChange={setBusy} trigger={<IconButton icon={TextColorIcon} label="Color" on={!!(chosen!.color || chosen!.bg)} />}>
                {() => (
                  <Colors
                    color={chosen!.color}
                    bg={chosen!.bg}
                    callout={chosen!.kind === "callout" ? { now: blocks.find((b) => b.id === chosen!.ids[0])?.color } : undefined}
                    onPick={(which, name) => (which === "callout" ? editor!.look(chosen!.ids, { color: name }) : editor!.color(which, name))}
                  />
                )}
              </Pop>
              <Pop label="Link" side="bottom" onOpenChange={(open) => (setBusy(open), open && listed.reload())} trigger={<IconButton icon={Link02Icon} label="Link" shortcut={whole ? undefined : "mod+k"} on={!!chosen!.href} data-link />}>
                {(close) => <LinkForm href={chosen!.href} pages={(listed.pages ?? []).filter((p) => p.file.actor !== file)} onSet={(href) => (close(), editor!.link(href))} />}
              </Pop>
              {chosen!.href && <IconButton icon={Unlink02Icon} label="Remove link" onClick={() => editor!.link(undefined)} />}
            </>
          )}
          {/* A comment about what is selected, written in a card at those words. */}
          <span className="pill-line" />
          <button type="button" className="tb" onMouseDown={keep} onClick={commentOn}>
            <Icon name={Comment01Icon} />
            <span>Comment</span>
          </button>
          {whole && (
            <>
              {(worded || !!turned!.length) && <span className="pill-line" />}
              <IconButton icon={Copy01Icon} label="Duplicate" onClick={() => editor!.duplicate(chosen!.ids)} />
              <IconButton icon={Delete02Icon} label="Delete" className="is-danger" onClick={() => editor!.remove(chosen!.ids)} />
            </>
          )}
        </div>
        )}
      </Float>

      <Float show={linked && !marking}>
        {() => (
        <div ref={sized} className="pill floats linked" style={over(live!, 32, true)}>
          <Tip label="Open link">
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => openLink(chosen!.href!)}>
              {/* A link to a page is said by that page's name, as it is now. */}
              <Icon name={pageOf(chosen!.href) ? LinkSquare02Icon : Link02Icon} />
              <span>{pageOf(chosen!.href) ? (listed.pages?.find((p) => p.file.actor === pageOf(chosen!.href))?.title || "Untitled") : chosen!.href!.replace(/^https?:\/\/(www\.)?|^mailto:/, "")}</span>
            </button>
          </Tip>
          <IconButton icon={Unlink02Icon} label="Remove link" onClick={() => editor!.link(undefined)} />
        </div>
        )}
      </Float>

      {/* It stays while its block is dragged: the drag is the pointer's hold on it. */}
      <Float show={!!grip && !!gripped}>
        {() => (
        <div className="grip" data-away={gripOpen || undefined} style={{ top: grip!.top, left: grip!.left }} onPointerLeave={(e) => !gripOpen && !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".page")) && setGrip(undefined)}>
          <Menu
            label="Block"
            width={200}
            onOpenChange={(open) => {
              setGripOpen(open);
              // The block its menu is about is picked, as the band picks one: it shows which, and the keys are about it.
              if (open) held.current?.choose([grip!.id]);
            }}
            trigger={<IconButton icon={DragDropVerticalIcon} label="Drag to move, press for more" side="left" onPointerDown={(e) => drag(e, grip!.id)} />}>
            {!SOLIDS.includes(gripped!.kind) && (
              <>
                <Sub icon={TextFontIcon} label="Turn into" width={188}>
                  <Turns checked={gripped!.kind} onTurn={(to) => editor!.turn(to, [grip!.id])} />
                </Sub>
                {/* A callout's ground and the color of its words: the plain one, or one of the colors, each shown as it is. Its icon is picked on the icon itself. */}
                {gripped!.kind === "callout" &&
                  (["color", "ink"] as const).map((which) => (
                    <Sub key={which} icon={which === "color" ? PaintBoardIcon : TextColorIcon} label={which === "color" ? "Background" : "Text color"} width={172}>
                      {[undefined, ...COLORS].map((name) => (
                        <Item key={name ?? "none"} media={<span className={`swatch callout-swatch is-${which}`} style={name && ({ "--c": `var(--${which === "color" ? "bg" : "tx"}-${name})` } as CSSProperties)} />} checked={gripped![which] === name} onSelect={() => editor!.look([grip!.id], { [which]: name })}>
                          {name ? name[0]!.toUpperCase() + name.slice(1) : "Default"}
                        </Item>
                      ))}
                    </Sub>
                  ))}
                <Line />
              </>
            )}
            <Item icon={Copy01Icon} onSelect={() => editor!.duplicate([grip!.id])}>
              Duplicate
            </Item>
            <Item icon={Delete02Icon} danger onSelect={() => (editor!.remove([grip!.id]), setGrip(undefined))}>
              Delete
            </Item>
          </Menu>
        </div>
        )}
      </Float>
      {/* The person's pages as a tree, in the panel beside the page, with the ways to add one in its head. */}
      {left === "pages" && (
        <Panel
          name={name}
          left
          top="auto"
          actions={
            <>
              <IconButton icon={FileAddIcon} label="Add subpage" onClick={() => onMake({ parent: file })} />
              <IconButton icon={Add01Icon} label="New page" onClick={() => void alto.newLiveFile().catch((e: unknown) => say(errorText(e), true))} />
            </>
          }
          onClose={() => setLeft(undefined)}
        >
          <section className="panel-part">
            <PageList here={file} onMake={onMake} onChange={onChange} say={say} />
          </section>
        </Panel>
      )}
      {/* The settings, in the kit's panel beside the page, as Canvas has its own. They are this device's. */}
      {settings && (
        <Panel name="Settings" top="auto" onClose={() => setSide(undefined)}>
          <section className="panel-part">
            <div className="panel-name">
              <h3>Page</h3>
            </div>
            <label className="panel-named">
              <span>Text size</span>
              <ChoiceField label="Text size" value={prefs.size} options={[...SIZES]} onChange={(size) => setPrefs({ size })} />
            </label>
            <label className="panel-switch">
              Full width
              <Switch label="Full width" on={prefs.wide} onChange={(wide) => setPrefs({ wide })} />
            </label>
            <label className="panel-switch">
              Check spelling
              <Switch label="Check spelling" on={prefs.spell} onChange={(spell) => setPrefs({ spell })} />
            </label>
          </section>
          <section className="panel-part">
            <div className="panel-name">
              <h3>Look</h3>
            </div>
            <label className="panel-switch">
              Glass
              <Switch label="Glass" on={prefs.glass} onChange={(glass) => setPrefs({ glass })} />
            </label>
            <label className="panel-switch">
              Dark theme
              <Switch label="Dark theme" on={dark} onChange={setDark} />
            </label>
          </section>
          {/* What empties the page or takes it away, kept at the panel's foot. */}
          <section className="panel-part settings-foot">
            {canEdit && (
              <button type="button" className="outline-btn" aria-disabled={blank || undefined} onClick={blank ? undefined : () => setClearing(true)}>
                Clear page
              </button>
            )}
            <button type="button" className="outline-btn is-danger" onClick={onDelete}>
              Delete page
            </button>
          </section>
        </Panel>
      )}
      {/* The file Import reads, picked in the browser's own dialog. */}
      <input ref={chooser} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={(e) => (void bring(e.target.files?.[0]), (e.target.value = ""))} />
      <Dialog open={!!templates} onOpenChange={(open) => !open && setTemplates(false)} title="Templates" about={templates === "here" && blank && canEdit ? "Pick one to start this page with." : "Pick one to start a new page with."} width={520}>
        <div className="templates">
          {TEMPLATES.map((t) => (
            <button key={t.name} type="button" className="template" onClick={() => start(t)}>
              <TemplateLook template={t} />
              <span className="template-name">{t.name}</span>
              <span className="template-about">{t.about}</span>
            </button>
          ))}
        </div>
      </Dialog>
      {/* The app's own info, in the panel at the left, where the pages are: one of the two at a time. It is wider than
          a panel of fields, and its inner edge is dragged to make it wider or narrower. */}
      {left === "about" && (
        <>
          <Panel name="App info" left width={wide} top="auto" onClose={() => setLeft(undefined)}>
            <About onCommands={() => setCommands(true)} say={say} />
          </Panel>
          {!tight && (
            <div
              className="panel-edge"
              role="separator"
              aria-orientation="vertical"
              aria-label="Width of App info"
              style={leftWidth}
              onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setSizing(true))}
              onPointerMove={(e) => sizing && setWide(wideIn(e.clientX - 8))}
              onPointerUp={() => setSizing(false)}
              onPointerCancel={() => setSizing(false)}
            />
          )}
        </>
      )}
      {/* The page's threads of comments: a press goes to one on the page. */}
      {side === "comments" && (
        <Panel name="Comments" top="auto" width={328} actions={<IconButton icon={Search01Icon} label="Search" on={finding} onClick={() => setFinding(!finding)} />} onClose={() => setSide(undefined)}>
          <Threads comments={state.comments} who={who} canEdit={canEdit} finding={finding} onOpen={openThread} />
        </Panel>
      )}
      {side === "people" && (
        <Panel name="Here now" top="auto" onClose={() => setSide(undefined)}>
          <section className="panel-part">
            <ul className="here-list">
              {people.map((p) => (
                <li key={p.id}>
                  <Face person={p} size={28} />
                  <span className="here-name">{p.me ? (p.name ? `${p.name} (you)` : "You") : (p.name ?? "Someone")}</span>
                  <small>{p.write ? "Can edit" : "View only"}</small>
                </li>
              ))}
            </ul>
          </section>
        </Panel>
      )}
      {/* The person's pages, to link to one where the caret is: the link is that page's name. */}
      <Dialog open={linking} onOpenChange={setLinking} title="Link to a page" about="Pick one of your pages. A link to it goes where you were typing." width={400}>
        <div className="link-pages is-all" role="group" aria-label="Your pages">
          {tree((listed.pages ?? []).filter((p) => p.file.actor !== file)).map((p) => (
            <button
              key={p.file.actor}
              type="button"
              className="link-page"
              style={{ paddingLeft: 8 + p.depth * 16 }}
              onClick={() => {
                setLinking(false);
                editor?.linkTo(`page:${p.file.actor}`, p.title || "Untitled");
              }}
            >
              <PageMark icon={p.icon} />
              <span>{p.title || "Untitled"}</span>
            </button>
          ))}
          {!listed.pages?.some((p) => p.file.actor !== file) && <p className="link-none">You have no other pages yet.</p>}
        </div>
      </Dialog>
      <Confirm open={clearing} onOpenChange={setClearing} title="Clear this page?" action="Clear" onAction={() => editor?.remove(blocks.map((b) => b.id))}>
        Everything written on it goes, for everyone on it. Its title, icon and cover stay, and Undo brings the writing back.
      </Confirm>
      <Dialog open={commands} onOpenChange={setCommands} title="Commands" about="What the keyboard does on a page. What is in the box is typed: at a line's start and then a space, or around the words." width={440}>
        <div className="commands">
          {COMMANDS.map((group) => (
            <section key={group.name}>
              <h3>{group.name}</h3>
              {group.rows.map((row) => (
                <div key={row.label} className="command">
                  <span>{row.label}</span>
                  {row.type && <code>{row.type}</code>}
                  {row.keys && <kbd>{keys(row.keys)}</kbd>}
                </div>
              ))}
            </section>
          ))}
        </div>
      </Dialog>
      {band.rect && <div className="marquee" style={band.rect} aria-hidden />}
      {drop && <div className="drop" style={{ top: drop.top, left: drop.left, width: drop.width }} />}
    </>
  );
}

/** `onSettled`: the page has the file's state, or its word on why it can't come. */
function Page({ worker, onSettled }: { worker: LiveWorker; onSettled: () => void }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  /** Where this page's person is in it, as last said to the file: said again only when it moves, a moment after it does. */
  const placed = useRef<{ where?: Where; timer?: ReturnType<typeof setTimeout> }>({});
  // This page says it is here as it attaches (the host's contextChanged): `tab` is its own name for itself, so it knows
  // which of the people on the page it is.
  const [tab] = useState(newId);
  useEffect(() => {
    try {
      setContext("default", { tab, ...(placed.current.where && { where: placed.current.where }) });
    } catch {
      // Not said: the page is on nobody's list of who is here, its own too.
    }
  }, [setContext, tab]);
  const tellWhere = useCallback(
    (where: Where | undefined) => {
      if (JSON.stringify(where) === JSON.stringify(placed.current.where)) return;
      placed.current.where = where;
      // Once for a run of keys: the others see a caret that keeps up, not every place it passed.
      placed.current.timer ??= setTimeout(() => {
        placed.current.timer = undefined;
        try {
          setContext("default", { tab, ...(placed.current.where && { where: placed.current.where }) });
        } catch {
          // Not said: the others keep the last place they heard.
        }
      }, 60);
    },
    [setContext, tab],
  );
  // Their names and pictures, asked of Alto when someone comes whose name isn't known yet. Asked once each: one Alto
  // has no name for stays without.
  const [known, setKnown] = useState<Record<string, { name?: string; image?: string }>>({});
  const peers = state?.peers ?? [];
  // And the page's author's, who may not be here.
  const unknown = [...new Set([...peers.map((p) => p.user), state?.author ?? "", ...(state?.comments ?? []).map((c) => c.author)])].filter((u) => u && !(u in known)).join(" ");
  useEffect(() => {
    if (!unknown) return;
    let gone = false;
    const asked = Object.fromEntries(unknown.split(" ").map((u) => [u, {}]));
    worker.profiles().then(
      (list) => !gone && setKnown((k) => ({ ...asked, ...k, ...Object.fromEntries(list.map((p) => [p.id, { name: p.name, image: p.image }])) })),
      () => !gone && setKnown((k) => ({ ...asked, ...k })),
    );
    return () => void (gone = true);
  }, [unknown, worker]);
  /** The people here: one each however many pages they have it open in, this page's own person first. */
  const self = peers.find((p) => p.id === tab)?.user;
  me.user = self ?? "";
  /** Who wrote a comment, or the page: their name and picture as far as Alto has said, and whether they are this page's own person. */
  const who = (author: string): Writer => ({ id: author, ...known[author], me: !!author && author === self });
  const people: Person[] = [];
  for (const p of peers) if (!people.some((x) => x.id === p.user)) people.push({ id: p.user, ...known[p.user], color: p.color, write: p.write, me: p.user === self });
  people.sort((a, b) => Number(b.me) - Number(a.me));
  /** Everyone else's place in the page: each other page it is open in, this person's own other windows too. */
  const cursors: Cursor[] = peers.filter((p) => p.id !== tab && p.where).map((p) => ({ id: p.id, name: known[p.user]?.name, image: known[p.user]?.image, color: p.color, where: p.where }));
  const canEdit = useCanWrite(worker);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const editor = useRef<Editor>(undefined);
  const page = useRef(state);
  page.current = state;
  // Every edit goes to the file as it is made: the page restarts once none is on its way.
  const unsent = useRef(0);
  useEffect(() => alto.onRestart(() => !unsent.current), []);

  const settled = !!state || connection.degraded;
  useEffect(() => void (settled && onSettled()), [settled, onSettled]);

  const said = (text: string, problem = true) => setToasts([{ id: Date.now(), text, problem }]);

  /**
   * Sends the file an edit. One it would refuse (a block too long) is never sent: it says why, and the editor shows the
   * file's blocks again.
   */
  function send(raw: Edit) {
    const now = page.current;
    if (!now) return;
    let edit: Edit;
    try {
      edit = readEdit(raw, now);
    } catch (e) {
      editor.current?.set(now.order.flatMap((id) => now.blocks[id] ?? []), true);
      return said(errorText(e));
    }
    if (!Object.keys(edit).length) return;
    unsent.current++;
    commands
      .edit(edit)
      .catch((e: unknown) => said(errorText(e)))
      .finally(() => unsent.current--);
  }

  /** A change to the comments, sent to the file: one it refuses says why. */
  const commented = (sent: Promise<unknown>) => void sent.catch((e: unknown) => said(errorText(e)));

  const share = () => void alto.share().catch((e: unknown) => said(errorText(e)));

  /** This page's file among the person's, as Alto's file calls name it. */
  async function mine() {
    const file = (await alto.files.list()).find((f) => f.actor === worker.id);
    if (!file) throw new Error("This page isn't in your files yet. Save it first.");
    return file;
  }
  /** One at a time: a second press while a copy is being made makes no second copy. */
  const busy = useRef(false);
  const once = (work: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    void work()
      // Their no to Alto's question is no problem.
      .catch((e: unknown) => (e instanceof CloudError && e.code === "cancelled" ? undefined : said(errorText(e))))
      .finally(() => (busy.current = false));
  };
  /** An edit to one of the person's pages by its file: this one through its own connection, another through one opened for it. */
  const change = async (actor: string, edit: Edit) => {
    if (actor === worker.id) return commands.edit(edit);
    const client = new StatewireClient<State | undefined, Commands>({ transport: cloudTransport<State, Commands>(await alto.liveWorkers.open(actor)) });
    try {
      await client.until();
      return await client.commands.edit(edit);
    } finally {
      client.dispose();
    }
  };
  /** Another file of the person's that starts as `edit`, opened in its own tab. */
  const make = (edit: Edit) =>
    once(async () => {
      const { id } = await alto.liveWorkers.create("Pages");
      await change(id, edit);
      const made = (await alto.files.list()).find((f) => f.actor === id);
      if (!made) throw new Error(`${edit.title || "The page"} was made, but didn't open. Find it in your files.`);
      await alto.files.open(made.address);
    });
  /** A copy of what this page holds now. Who this one is shared with, and its pin, stay with it. */
  const duplicate = () => {
    const now = page.current;
    if (now) make({ title: `${now.title || "Untitled"} copy`.slice(0, MAX.title), ...(now.icon && { icon: now.icon }), ...(now.cover && { cover: now.cover, coverMotion: now.coverMotion }), ...(now.tags.length > 0 && { tags: now.tags }), ...(now.details && { details: true }), ...diff([], now.order.flatMap((b) => now.blocks[b] ?? [])) });
  };
  // Alto asks the person first, saying what Delete does to this file, and closes the page once it is gone.
  const remove = () =>
    once(async () => {
      const file = await mine();
      await alto.files.delete(file.address, { from: file.name });
    });

  return (
    <>
      {/* Until its state comes there is the skeleton (App); Waiting says why it can't come. */}
      {state ? <Sheet file={worker.id} state={state} canEdit={canEdit} people={people} cursors={cursors} onWhere={tellWhere} author={state.author ? who(state.author) : undefined} who={who} self={who(self ?? "")} send={send} onComment={(comment) => commented(commands.comment(comment))} onResolve={(id, resolved) => commented(commands.resolve({ id, resolved }))} onUncomment={(id) => commented(commands.uncomment({ id }))} onRecomment={(id, text) => commented(commands.recomment({ id, text }))} onReact={(id, reaction) => commented(commands.react({ id, reaction }))} say={said} onDuplicate={duplicate} onDelete={remove} onMake={make} onChange={change} onShare={share} editor={editor} /> : connection.degraded && <Waiting connection={connection} worker={worker} what="page" />}
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** The page's shape while it is on its way: what was over its title, its title and its blocks, each where it will be. */
function Wait({ shape }: { shape?: Shape }) {
  const [prefs] = usePrefs();
  // The column may be another width than when the shape was kept: the words then fill more lines of it, or fewer.
  const doc = useRef<HTMLDivElement>(null);
  const [col, setCol] = useState<number>();
  useLayoutEffect(() => setCol(doc.current?.clientWidth), [shape]);
  const fit = shape?.col && col ? shape.col / col : 1;
  const rows = (shape?.rows ?? []).map((row) => {
    const words = ((row.lines - 1) * 100 + row.last) * fit;
    const lines = Math.max(1, Math.ceil(words / 100));
    return row.lines && row.last && fit !== 1 ? { ...row, lines, last: Math.round(words - (lines - 1) * 100) } : row;
  });
  return (
    <div className="page wait" data-size={prefs.size === "default" ? undefined : prefs.size} data-wide={prefs.wide || undefined}>
      {/* Which page it is comes in a moment: until then there is no shape to draw, and a wrong one would jump. */}
      {shape && (
        <div className="sheet">
          <div className="head">
            {shape.cover && (
              <div className="cover">
                <Skeleton width="100%" height="100%" radius={16} />
              </div>
            )}
            {shape.icon && (
              <div className="wait-icon">
                <Skeleton width={48} height={48} radius={12} />
              </div>
            )}
            {shape.adds && <div className="adds" />}
            {shape.crumbs && (
              <div className="crumbs">
                <Skeleton width={120} height={12} />
              </div>
            )}
          </div>
          <div className="wait-title">
            <Skeleton width={shape.title} height={26} radius={8} />
          </div>
          {/* Its details, as high as they were: the line of who and when, and where there was a second row, tags. */}
          {!!shape.details && (
            <div className="details" style={{ height: shape.details }}>
              <p className="byline">
                <Skeleton width={18} height={18} radius={999} />
                <Skeleton width={190} height={12} />
              </p>
              {shape.details >= 40 && (
                <div className="tags">
                  <Skeleton width={52} height={20} radius={999} />
                  <Skeleton width={44} height={20} radius={999} />
                </div>
              )}
            </div>
          )}
          {/* The blocks' own elements and styles, with a bar for each line of words: each is as high as it will be. */}
          <div ref={doc} className="doc">
            {rows.map((row, i) =>
              row.kind === "divider" ? (
                <hr key={i} className="blk" />
              ) : row.kind === "table" ? (
                // A table waits as one piece, as high as it was.
                <div key={i} className="blk" data-kind="table" style={{ height: row.high }}>
                  <Skeleton width="100%" height="100%" radius={10} />
                </div>
              ) : row.kind === "sandbox" ? (
                // A sandbox waits as its card, empty.
                <div key={i} className="blk" data-kind="sandbox" />
              ) : (
                <div key={i} className="blk" data-kind={row.kind} data-indent={row.indent}>
                  {Array.from({ length: row.lines }, (_, line) => (
                    <span key={line} className="wait-line">
                      {(line < row.lines - 1 || row.last > 0) && <Skeleton width={`${line < row.lines - 1 ? 100 : row.last}%`} height="0.7em" />}
                    </span>
                  ))}
                </div>
              ),
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The page behind its skeleton, which fades into it once the file is found and its state is here. */
function App() {
  const [shown, setShown] = useState<Awaited<ReturnType<typeof start>>>();
  const [settled, setSettled] = useState(false);
  const [shape, setShape] = useState<Shape>();
  useEffect(() => void start((file) => setShape(shapeOf(file))).then(setShown), []);
  const settle = useCallback(() => setSettled(true), []);
  return (
    <div className="load">
      <SkeletonReveal loading={!shown?.problem && !settled} skeleton={<Wait shape={shape} />}>
        {shown?.worker ? (
          <Page worker={shown.worker} onSettled={settle} />
        ) : (
          shown?.problem && (
            <div className="alone" role="alert">
              <p>{shown.problem}</p>
            </div>
          )
        )}
      </SkeletonReveal>
    </div>
  );
}

/** The file Alto opened the app on, or one the person picks. `onFile`: which it is, as soon as that is known. */
async function start(onFile: (id: string) => void): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Pages" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Pages from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open a page from Alto's Home." };
  onFile(id);
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

createRoot(document.getElementById("root")!).render(<App />);
