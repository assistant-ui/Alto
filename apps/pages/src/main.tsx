// Pages' page: the file's title and blocks, live for everyone on the file. The blocks are one editable element that
// editor.ts runs; this file puts it on the page with what floats over it: the bar, whose first pill is the page's own
// (its icon and title, with the page's menu), the menu a "/" opens, the marks over
// selected words, a link's own pill, and the grip beside the block under the pointer. Over the title are the page's
// cover and icon, and the buttons that add them. A drag from the ground beside the column draws a band, which picks the
// blocks it touches whole (alto-ui/marquee). The page and its one command are
// the file's Statewire host's (backend/src/host.ts), over cloudTransport: the editor hands back what the person changed
// as an Edit, and Statewire lays the edits the file hasn't answered yet over the page it has (optimistic), so typing
// never waits. Nothing is kept here.
import {
  Add01Icon,
  AiMagicIcon,
  ArrowMoveDownRightIcon,
  ArrowUp02Icon,
  AtIcon,
  Attachment01Icon,
  BubbleChatIcon,
  Cancel01Icon,
  Comment01Icon,
  CheckmarkBadge01Icon,
  CheckListIcon,
  ClipboardIcon,
  ComponentIcon,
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
  HeadphonesIcon,
  HighlighterIcon,
  InformationCircleIcon,
  Image01Icon,
  KeyboardIcon,
  HtmlFile01Icon,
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
  Video01Icon,
} from "@hugeicons/core-free-icons";
import { cut } from "../../../packages/protocol/src/cut";
import { alto, CloudError, type Linkable, type LiveWorker, type LiveWorkerProfile } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { ago } from "alto-ui/ago";
import { useAppName } from "alto-ui/app-name";
import { listRow } from "alto-ui/in-time";
import { AltoEyes, useAltoReady, useEarlierChats } from "alto-ui/alto-eyes";
import "alto-ui/caret-in-sight";
import { useSharedDraft, type KeepsUnsaved } from "alto-ui/shared-draft";
import { onRestart } from "alto-ui/restart";
import { Flag } from "alto-ui/flag";
import { dataUrl } from "alto-ui/attach";
import { commitFirst, composing, MAC, shortcutKey } from "alto-ui/keys";
import { copyText } from "alto-ui/clipboard";
import { carriedOut, errorText } from "alto-ui/error-text";
import { textOf } from "alto-ui/file-text";
import { findByName, nameMatch } from "alto-ui/find";
import { shownInside } from "alto-ui/here";
import { Avatar, commenting, Confirm, Dialog, Fold, Icon, IconButton, Item, keep, kept, keys, LikeButton, Line, Menu, Notice, Panel, pastedFiles, Pop, SidebarItem, SidebarSection, Skeleton, SkeletonReveal, Sub, Switch, Tags, Tip, Toasts, TooLong, useBack, useNarrow, Waiting, type AnyIcon, type Toast } from "alto-ui/kit";
import { Bg } from "alto-ui/kit/bg";
import "alto-ui/kit/mark-space";
import { BgChoice } from "alto-ui/kit/bg-choice";
import { CalendarPop } from "alto-ui/kit/calendar";
import { AltoLogo } from "alto-ui/kit/logos";
import { ScrollFade } from "alto-ui/kit/scroll-fade";
import { Float, menuKey, SignRows } from "alto-ui/kit/sign-menu";
import { isDark, setDark, useDark } from "alto-ui/kit/theme";
import { useCanWrite } from "alto-ui/live";
import { useMarquee } from "alto-ui/marquee";
import { keepScroll } from "alto-ui/places";
import { newFile } from "alto-ui/new-file";
import { saveName } from "alto-ui/save-name";
import { onPageBack, Sending } from "alto-ui/on-page-away";
import { oneLine } from "alto-ui/one-line";
import { useTemplateAsked } from "alto-ui/templates";
import { useMinute } from "alto-ui/use-minute";
import { useUnsaved } from "../../shared/use-unsaved";
import { Fragment, lazy, memo, Suspense, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useSyncExternalStore } from "react";
import { useStatewire, type Statewire, type StatewireClient } from "statewire";
import { CommentSaves, type CommentEdit } from "alto-ui/lay";
import { useWordNotes } from "alto-ui/removed-words";
import { isFromBefore, joinTyping, notKept, useKeepUnsent } from "../../shared/use-keep-unsent";
import { useFirstContent } from "../../shared/first-content";
import type { SandboxFile } from "../../shared/sandbox/files";
import { addComment, answeredSince, editedSince, apply, CODES, COMMENTS, diff, editComment, emptyPage, filesFrom, fromPage, gridText, MAX, mediaText, metadataOf, numbered, skillName, reactComment, readComment, readEdit, removeComment, resolveComment, sandboxText, PROJECT, SOLIDS, tableText, withIds, withIdsOn, type Block, type CommentInput, type Edit, type Kind, type Media, type Where, type PageLook } from "../shared/doc";
import type { Commands, State } from "../backend/src/host";
import { isSeen, type Named, type Seen } from "../shared/named";
import { GLYPHS } from "../shared/glyphs";
import { wordList } from "alto-ui/gone";
import type { Desk } from "./assistant";
import { offerPage } from "./offer";
import { blockWords, filesOf, fromText, gridIn, mediaIn, rowsOf, skillIn, toDocument, toPlain, toText } from "./clip";
import { Editor, tableAt } from "./editor";
import { drawn, GLYPH, glyphOf, PageIcon, PageMark } from "./glyphs";
import { IconPicker } from "./icon-picker";
import { Composer, Marks, offsetIn, Thread, Threads, type About as Quoted, type Writer } from "./comments";
import { Peers, whereNow, type Cursor } from "./peers";
import { useNamed } from "./named";
import { Find } from "./find";
import { FlagMarks } from "./flagged";
import { keepCopy, type Copy } from "./kept-copy";
import { useAnchor, usePlaced } from "./placed";
import { usePrefs } from "./prefs";
import { Settings } from "./settings";
import { asShown, lists, useHeldOrder } from "./page-list";
import { ancestors, laid, moveParents, type Listed, type Row } from "./page-tree";
import { reach } from "./reach";
import { unsaved } from "../../shared/sandbox/code-field";
import { Example, type Ran } from "./example";
import { Runs, sameFiles, type Missed } from "./runs";
import { componentsOf } from "../../shared/sandbox/react";
import { FileEditor } from "../../shared/sandbox/file-editor";
import { Sandbox, SandboxHead } from "./sandbox";
import { DocTable } from "./table";
import { sayDay, TagMenu, useTags, type Tag } from "./tagging";
import { BIT, COLORS, fromMarkdown, inAlto, isTag, linkOf, newLinkOf, pageOf, plain, toMarkdown, type Color, type Mark } from "../shared/inline";
import { sawMove, type SawMove } from "alto-ui/as-seen";
import { foreseeMoves } from "alto-ui/lay-blocks";
import { applyWithComments } from "../shared/comments";
import { isPicture } from "./media";
import { AppPage } from "./app";
import { Files, MediaBlock, noteFiles, PageFiles, sidesIn, TAKES } from "./media";
import { DocGrid } from "./grid";
import { templateBlocks, TEMPLATES, type Template } from "./templates";
import { drawnAs, paper, shapeKey, type Shape } from "./wait";


/** Who this page is open as, once the file has said (the page's root keeps it in step): a comment not yet answered is theirs. */
const me = { user: "" };
/** This page's edits and comments the file hasn't answered yet, made in the page as the file has it. */
function optimistic(draft: State, command: Statewire.Command<Commands>, sent: StatewireClient.OptimisticContext) {
  if (isFromBefore(sent)) return;
  if (command.method === "edit") foreseeMoves(draft, command.params[0], () => applyWithComments(draft, command.params[0]));
  else if (command.method === "named") {
    const [now, seen] = command.params;
    if (!isSeen(draft, seen)) return;
    draft.named = now;
    if (seen.title !== undefined) draft.title = now.title;
  }
  else if (command.method === "comment") {
    try {
      addComment(draft.comments, readComment(command.params[0], draft.comments), { author: me.user, at: Date.now() });
    } catch {
      // One the file will refuse: it says why when it does.
    }
  } else if (command.method === "resolve") {
    const { id, resolved } = command.params[0];
    resolveComment(draft.comments, id, resolved);
  } else if (command.method === "uncomment") {
    const { id, saw, revs } = command.params[0];
    if (!answeredSince(draft.comments, id, saw) && !editedSince(draft.comments, id, revs)) removeComment(draft.comments, id);
  } else if (command.method === "react") {
    const { id, reaction, give } = command.params[0];
    reactComment(draft.comments, id, reaction, me.user, give);
  } else if (command.method === "recomment") {
    try {
      editComment(draft.comments, command.params[0], Date.now());
    } catch {
      // Words the file will refuse: it says why when it does.
    }
  }
}

/** The sections the menus of blocks are in, in their order, after Base's DocSlashMenu. */
const GROUPS = ["Alto", "Pages", "Media", "Components", "Basic", "Advanced", "Mention"] as const;
type Group = (typeof GROUPS)[number];
/**
 * What a block can be, as the menus name it, in the order they list it. `about`: a few words on what it is, beside its
 * name in the "/" menu, or `typed`: what makes one at a line's start. `group`: the section it is in. `find`: more words the "/" menu knows it by.
 */
const KINDS: { kind: Kind; label: string; icon: AnyIcon; about?: string; typed?: string; group: Group; find?: string }[] = [
  { kind: "text", label: "Text", icon: TextIcon, about: "Plain writing", group: "Basic", find: "paragraph plain" },
  { kind: "h1", label: "Heading 1", icon: Heading01Icon, typed: "#", group: "Basic", find: "h1 title" },
  { kind: "h2", label: "Heading 2", icon: Heading02Icon, typed: "##", group: "Basic", find: "h2" },
  { kind: "h3", label: "Heading 3", icon: Heading03Icon, typed: "###", group: "Basic", find: "h3" },
  { kind: "todo", label: "To-do list", icon: CheckListIcon, typed: "[]", group: "Basic", find: "todo task checkbox checklist" },
  { kind: "bullet", label: "Bulleted list", icon: LeftToRightListBulletIcon, typed: "-", group: "Basic", find: "ul" },
  { kind: "number", label: "Numbered list", icon: LeftToRightListNumberIcon, typed: "1.", group: "Basic", find: "ol ordered" },
  { kind: "quote", label: "Quote", icon: QuoteDownIcon, typed: ">", group: "Basic", find: "blockquote" },
  { kind: "callout", label: "Callout", icon: InformationCircleIcon, about: "A note that stands out", group: "Basic", find: "note aside info tip" },
  { kind: "code", label: "Code", icon: SourceCodeIcon, typed: "```", group: "Basic", find: "pre snippet" },
  { kind: "table", label: "Table", icon: TableIcon, about: "Rows and columns", group: "Basic", find: "data grid cells" },
  { kind: "divider", label: "Divider", icon: SolidLine01Icon, typed: "---", group: "Basic", find: "line rule hr" },
  { kind: "math", label: "Math", icon: FunctionIcon, about: "An equation, in LaTeX", group: "Advanced", find: "equation formula katex" },
  { kind: "grid", label: "HTML", icon: HtmlFile01Icon, about: "A box of HTML, with room for more", group: "Advanced", find: "box component design system kit preview embed" },
  { kind: "sandbox", label: "Sandbox", icon: SourceCodeSquareIcon, about: "A small web app, in files, that runs", group: "Advanced", find: "html preview live run demo embed code files tree app" },
  { kind: "example", label: "Example", icon: ComponentIcon, about: "Code that uses this page's files, live", group: "Components", find: "component react jsx" },
  { kind: "app", label: "App", icon: LayoutTemplateIcon, about: "A page of another app, live", group: "Advanced" },
  { kind: "media", label: "File", icon: Attachment01Icon, group: "Media" },
];
/** What the "/" menu offers before the blocks: things the page does. */
const DOES: { kind: "assistant" | "page" | "link" | "templates" | "mention" | "highlight" | "comment" | keyof typeof TAKES; label: string; icon: AnyIcon; about?: string; group: Group; find?: string }[] = [
  { kind: "assistant", label: "Ask Alto", icon: AltoLogo, about: "Write or edit this page", group: "Alto", find: "ask alto ai assistant chat help generate prompt" },
  { kind: "page", label: "Page", icon: FileAddIcon, about: "A new page inside this one", group: "Pages", find: "subpage new" },
  { kind: "link", label: "Link to page", icon: LinkSquare02Icon, about: "A link to one of your pages", group: "Pages", find: "mention reference" },
  { kind: "templates", label: "Templates", icon: LayoutTemplateIcon, about: "Start from a ready page", group: "Pages", find: "template start" },
  { kind: "image", label: "Image", icon: Image01Icon, about: "Upload an image", group: "Media", find: "picture photo" },
  { kind: "video", label: "Video", icon: Video01Icon, about: "Upload a video", group: "Media", find: "movie clip" },
  { kind: "audio", label: "Audio", icon: HeadphonesIcon, about: "Upload audio", group: "Media", find: "sound music recording" },
  { kind: "file", label: "File", icon: Attachment01Icon, about: "Upload a file", group: "Media", find: "attachment document pdf" },
  { kind: "highlight", label: "Highlight", icon: HighlighterIcon, about: "Mark this line", group: "Basic", find: "mark color" },
  { kind: "comment", label: "Comment", icon: Comment01Icon, about: "Say something about this line", group: "Basic", find: "note discuss" },
  { kind: "mention", label: "Files", icon: AtIcon, about: "Reference a file", group: "Mention", find: "mention reference" },
  { kind: "mention", label: "Pages", icon: File01Icon, about: "Reference a page", group: "Mention", find: "mention reference" },
  { kind: "mention", label: "Chats", icon: BubbleChatIcon, about: "Reference a chat", group: "Mention", find: "mention reference" },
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
      { label: "Go to the bar over selected words", keys: "alt+F10" },
    ],
  },
  {
    name: "Blocks",
    rows: [
      { label: "Any block", type: "/" },
      { label: "A person, a page or a file", type: "@" },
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

/** Reads the shape off the page as it is drawn now. `adds`: the buttons that add an icon or a cover have their row. */
function measured(sheet: HTMLElement, adds: boolean, look: PageLook): Shape {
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
      ...((kind === "table" || kind === "grid" || kind === "example" || kind === "media") && { high: Math.round(box.height) }),
      last: end && !("empty" in el.dataset) ? Math.round(Math.max(4, Math.min(100, ((end.right - box.left - left) / (box.width - left - right)) * 100))) : 0,
    });
  }
  return { look, project: sheet.classList.contains("is-project"), cover: !!sheet.querySelector(".cover"), crumbs: !!sheet.querySelector(".crumbs"), skill: sheet.querySelector<HTMLElement>(".skill")?.offsetHeight, details: sheet.querySelector<HTMLElement>(".details")?.offsetHeight, icon: !!sheet.querySelector(".page-icon"), adds, title: wide, col: sheet.querySelector(".doc")!.clientWidth, rows };
}

/**
 * Which panels are open beside the page, kept on this device as its other view settings are: after a refresh, and on
 * the next page opened, they are as they were left.
 */
type Open = { left?: "pages" | "about"; side?: "settings" | "people" | "comments"; widths?: Widths };
/** The page's panels, with how wide each is until its edge is dragged, and how wide it can be made: the app's info holds more than a column of fields. */
const PANELS = { pages: [296, 480], about: [480, 760], settings: [296, 480], people: [296, 480], comments: [328, 480] } as const;
type PanelName = keyof typeof PANELS;
type Widths = Partial<Record<PanelName, number>>;
/** What the page keeps between its panels while they are made wider, and the least a panel is. */
const [MIDDLE, LEAST] = [376, 264];
/** How wide the window is, near enough: a panel gives way as it is made smaller. */
const useAcross = () =>
  useSyncExternalStore(
    (changed) => (addEventListener("resize", changed), () => removeEventListener("resize", changed)),
    () => Math.floor(innerWidth / 16) * 16,
  );
const OPEN = "pages.open";
function openKept(): Open {
  try {
    const kept = JSON.parse(localStorage.getItem(OPEN) ?? "{}") as Partial<Open>;
    return {
      left: kept.left === "pages" || kept.left === "about" ? kept.left : undefined,
      side: kept.side === "settings" || kept.side === "people" || kept.side === "comments" ? kept.side : undefined,
      widths: Object.fromEntries(Object.entries(kept.widths ?? {}).filter(([name, n]) => name in PANELS && Number.isFinite(n))),
    };
  } catch {
    return {};
  }
}

/** Hands the person a file of `text`: a link with `download`, which Alto lets an app's frame press. */
function download(name: string, ending: string, type: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement("a"), { href: url, download: saveName(name, ending, "Untitled") }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const coarse = matchMedia("(pointer: coarse)");
/** Too narrow for anything beside the column (styles.css). */
const narrow = matchMedia("(max-width: 720px)");
const newId = () => `b${Math.random().toString(36).slice(2, 12)}`;
/** A template as an edit to a page with nothing on it: its name, its icon and its writing. */
const fromTemplate = (t: Template): Edit => ({ title: t.name, icon: t.icon, ...(t.skill !== undefined && { skill: t.skill }), ...diff([], templateBlocks(t).map((b) => ({ id: newId(), ...b }))) });
/**
 * The title a page takes from the heading its Markdown starts with: its plain words. None where those would lose some
 * of it: words past a title's length, or where a link goes, unless its words are the address.
 */
function titleOf(heading: string): string | undefined {
  const runs = fromMarkdown(heading);
  const title = oneLine(plain(runs));
  const lost = runs.some((r) => r.href && !isTag(r.href) && r.href !== linkOf(r.text) && r.href !== `mailto:${r.text}`);
  return lost || title.length > MAX.title ? undefined : title;
}
export const templateNamed = (name: string) => TEMPLATES.find((t) => t.name === name);

/** What a page's cover is picked from, and under it whether the cover flows. */
function Covers({ value, motion, onPick, onMotion }: { value: string; motion: boolean; onPick: (cover: string) => void; onMotion: (motion: boolean) => void }) {
  return (
    <>
      <BgChoice label="Covers" value={value} onPick={onPick} />
      <label className="panel-switch covers-motion">
        Motion
        <Switch label="Motion" on={motion} onChange={onMotion} />
      </label>
    </>
  );
}

/** In a control that has the keyboard and works on what is selected on the page: that is held while this is shown (Editor.hold). */
function Hold({ editor }: { editor: Editor }) {
  useLayoutEffect(() => (editor.hold(true), () => editor.hold(false)), [editor]);
  return null;
}

/** The field a link is typed in: Enter, or its button, sets it. */
function LinkForm({ href, file, onSet }: { href?: string; file: string; onSet: (href: string) => void }) {
  const pages = (asShown(usePages(true)) ?? []).filter((p) => p.file.actor !== file);
  // A link to a page has no address to show: the page it goes to is marked among the pages under the field.
  const [text, setText] = useState(pageOf(href) || isTag(href) ? "" : (href ?? ""));
  const link = newLinkOf(text);
  const set = (e: FormEvent) => {
    e.preventDefault();
    if (link) onSet(link);
  };
  // What is typed finds a page by its name as well: the first few that have it, or the first few of all.
  const found = findByName(pages.filter((p) => !p.byName), text, (p) => p.title || "Untitled").slice(0, 5);
  return (
    <>
      <form className="field link-field" aria-label="Link" onSubmit={set}>
        <input aria-label="Address" placeholder="Paste a link, or find a page" autoComplete="off" spellCheck={false} value={text} onChange={(e) => setText(e.target.value)} />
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
 * The person's pages for a list of them: what was listed last on this device at once, and read again whenever `reload`
 * is called (as the list is shown). `rows`: as a list draws them. `failed`: why they couldn't be read, while there are none to show.
 * `hold`: as useHeldOrder has it.
 */
function usePages(hold: boolean) {
  const now = useSyncExternalStore(lists.on, lists.now);
  const order = useHeldOrder(now, hold);
  return useMemo(() => ({ ...now, order, rows: laid({ pages: now.pages, order }), reload: lists.reload }), [now, order]);
}

/** A page's icon as it is said: its emoji, or its glyph's name. */
const iconSaid = (icon: string) => (icon.startsWith(GLYPH) ? (GLYPHS.find((g) => g.name === glyphOf(icon))?.label ?? "None") : icon);

/** A day and the time of it, as the person's own language writes them: when a page was made. */
const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * What says a page is a skill, under its title: the mark, the name agents call it by, and what it does and when to use
 * it, which is written here.
 */
function Skill({ name, about, canEdit, unsaved, onChange }: { name: string; about: string; canEdit: boolean; unsaved?: KeepsUnsaved; onChange: (skill: string | null, from?: string) => Promise<boolean> }) {
  const taken = useRef(false);
  // The field saves as it goes, too: made an ordinary page, only words that somebody else took away before the file had them make it a skill again.
  // Words over the limit aren't sent: they wait in the field, and on the next page, until they fit.
  const { value, ...field } = useSharedDraft(about, async (skill, from) => skill.length <= MAX.skill && (taken.current || skill === from || onChange(skill, from)), { line: true, unsaved });
  return (
    <div className="skill" role="group" aria-label="Skill">
      <p>
        <span className="tag">
          <Icon name={AiMagicIcon} size={12} />
          <span>Skill</span>
        </span>
        <code>{name}</code>
      </p>
      {(canEdit || about) && (
        <textarea
          aria-label="What it does and when to use it"
          placeholder="What does it do, and when should an agent use it?"
          rows={1}
          readOnly={!canEdit}
          value={value}
          {...field}
          onKeyDown={(e) => !composing(e) && e.key === "Enter" && !commitFirst(e) && e.preventDefault()}
        />
      )}
      {canEdit && <TooLong length={value.trim().length} most={MAX.skill} to="save it" />}
      {canEdit && <IconButton icon={Cancel01Icon} label="Make it an ordinary page" className="details-hide" onClick={() => ((taken.current = true), void onChange(null))} />}
    </div>
  );
}

/** Appending a row can move a choice under a press when a sheet grows upward, a submenu flips or a dialog recenters. */
function holdHeight(list: HTMLDivElement | null) {
  if (!list) return;
  list.style.height = `${list.offsetHeight}px`;
  return () => void list.style.removeProperty("height");
}

/** The pages one can go under. Those inside it aren't here. One that may be is here, off, so the rows stay in place as pages answer. */
function MoveParents({ rows, page, move }: { rows: Row[]; page: Listed; move: (parent: string) => void }) {
  const narrow = useNarrow();
  const { none, choices } = moveParents(rows, page);
  const items = (
    <>
      <Item checked={none} onSelect={() => move("")}>
        No page
      </Item>
      {choices.map(({ row: p, disabled }) => (
        <Item key={p.file.address} media={<PageMark icon={p.icon} />} disabled={disabled} checked={p.file.actor === page.parent} onSelect={() => move(p.file.actor!)}>
          {p.title || "Untitled"}
        </Item>
      ))}
    </>
  );
  return narrow ? <div ref={holdHeight}>{items}</div> : items;
}

/**
 * The person's pages, in the panel the app's own button opens, in the kit's sidebar rows: those pinned under their own
 * label, then all of them as a tree. A press opens one in its tab, and each has a menu of its own: pin it, add a page
 * under it, move it under another, delete it. `here`: the page this is. `onChange`: an edit to one of the pages. What
 * was listed last shows at once and is read again. With nothing kept yet the file names come first, flat, and each row gets
 * its own title, icon and menu as its page answers; pins and the tree wait for all of them. `offline`: as Sheet has it, so no row has a menu.
 */
function PageList({ here, offline, onMake, onChange, say }: { here: string; offline?: boolean; onMake: (edit: Edit) => void; onChange: (actor: string, edit: Edit) => Promise<unknown>; say: (text: string, problem?: boolean) => void }) {
  // Moving a row in the DOM takes its open menu out of the browser's top layer. Sort after it closes, but keep the actions current.
  const [atMenu, setAtMenu] = useState<string>();
  const hold = useNarrow() && atMenu ? holdHeight : undefined;
  const { pages, rows, failed, reload } = usePages(!!atMenu);
  useEffect(reload, [reload]);
  useEffect(() => onPageBack(lists.refresh), []);
  // Even adding at the end moves every row up on a phone, where the sheet grows from the bottom.
  const [pressed, setPressed] = useState<Row[]>();
  const tap = useRef<number>(undefined);
  const release = () => {
    clearTimeout(tap.current);
    setPressed(undefined);
  };
  useEffect(() => () => clearTimeout(tap.current), []);
  // Touch sends pointerup and pointerleave before it finds the row to click. Only a tap with no click needs the timeout.
  const up = (e: ReactPointerEvent) => {
    if (e.pointerType !== "touch") return release();
    tap.current = window.setTimeout(release, 500);
  };
  if (pressed && !pages) setPressed(undefined);
  if (atMenu && !pages?.some((p) => p.file.actor === atMenu)) setAtMenu(undefined);
  const shown = pressed ?? rows;
  if (!pages && failed)
    return (
      <div className="alone page-list-none" role="alert">
        <p>{failed}</p>
      </div>
    );
  const problem = (e: unknown) => (e instanceof CloudError && e.code === "cancelled" ? undefined : say(errorText(e), true));
  /** A change to a page's own (its pin, the page it is under), then the list as it is after it. */
  const change = (p: Listed, edit: Pick<Edit, "parent" | "pinned">) => void lists.update(p, edit, () => onChange(p.file.actor!, edit)).catch(problem);
  const menu = (p: Listed) => (
    <Menu
      label={p.title || "Untitled"}
      align="end"
      width={200}
      trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}
      onOpenChange={(open) => setAtMenu(open ? p.file.actor : undefined)}
    >
      <Item icon={PinIcon} onSelect={() => change(p, { pinned: !p.pinned })}>
        {p.pinned ? "Unpin" : "Pin"}
      </Item>
      <Item icon={FileAddIcon} onSelect={() => onMake({ parent: p.file.actor })}>
        Add subpage
      </Item>
      <Sub icon={ArrowMoveDownRightIcon} label="Move under" width={224}>
        <MoveParents rows={shown} page={p} move={(parent) => change(p, { parent })} />
      </Sub>
      <Line />
      {/* Alto asks the person first, saying what Delete does to that file. */}
      <Item icon={Delete02Icon} danger onSelect={() => void lists.update(p, null, () => alto.files.delete(p.file.address, { from: p.file.name })).catch(problem)}>
        Delete
      </Item>
    </Menu>
  );
  const key = (p: Listed) => p.file.actor ?? p.file.address;
  const row = (p: Row, depth: number) => (
    <div
      key={key(p)}
      ref={listRow}
      data-list-address={p.file.address}
      style={{ paddingLeft: depth * 16 }}
      onPointerDown={() => {
        clearTimeout(tap.current);
        setPressed(rows);
      }}
      onPointerUp={up}
      onPointerCancel={release}
      onPointerLeave={(e) => e.pointerType !== "touch" && release()}
      onClickCapture={release}
    >
      <SidebarItem
        icon={p.icon ? undefined : File01Icon}
        media={p.icon ? <PageMark icon={p.icon} /> : undefined}
        selected={p.file.actor === here}
        end={!offline && p.file.actor && (p.byName !== "waiting" || p.answeredBefore) ? menu(p) : undefined}
        onClick={() => {
          const file = pressed ? pages?.find((page) => key(page) === key(p))?.file : p.file;
          if (file && file.actor !== here) void alto.files.open(file.address).catch(problem);
        }}
      >
        {p.title || "Untitled"}
      </SidebarItem>
    </div>
  );
  const pinned = shown.filter((p) => p.top);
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
          <div ref={hold} className="page-rows">
            {pinned.map((p) => row(p, 0))}
          </div>
        </SidebarSection>
      )}
      <SidebarSection label="All pages">
        <div ref={hold} className="page-rows">
          {shown.map((p) => row(p, p.depth))}
        </div>
      </SidebarSection>
    </SkeletonReveal>
  );
}

/**
 * A template as the page it makes, small: its icon, its name as the title, and its blocks in the page's own styles, so
 * the picture is what picking it gives. Only to look at.
 */
function TemplateLook({ template }: { template: Template }) {
  const blocks = templateBlocks(template);
  const rows = numbered(blocks);
  return (
    <span className="template-look" aria-hidden>
      <span className="template-sheet">
        <span className="template-mark">{template.icon}</span>
        <span className="template-title">{template.name}</span>
        {template.skill !== undefined && (
          <span className="tag">
            <Icon name={AiMagicIcon} size={12} />
            <span>Skill</span>
          </span>
        )}
        <span className="doc">
          {blocks.map((b, i) => {
            const depth = b.indent ?? 0;
            // A table, small: its rows of cells, with no way to type in them. A grid is one of its boxes' names.
            if (b.kind === "table" || b.kind === "grid")
              return (
                <span key={i} className="blk template-table">
                  {(b.kind === "grid" ? gridIn(b.text).map((row) => row.map((c) => c.name)) : rowsOf(b.text)).map((row, r) => (
                    <span key={r}>
                      {row.map((cell, c) => (
                        <span key={c}>{cell || "\u200b"}</span>
                      ))}
                    </span>
                  ))}
                </span>
              );
            // Another app's page has no small picture: its room.
            if (b.kind === "app") return <span key={i} className="blk" data-kind="app" />;
            // A sandbox, small: its page's code, as a block of code. So is an example.
            if (b.kind === "example")
              return (
                <span key={i} className="blk" data-kind="code">
                  {b.text}
                </span>
              );
            if (b.kind === "sandbox")
              return (
                <span key={i} className="blk" data-kind="code">
                  {filesOf(b.text).find((f) => f.path === "index.html")?.text || "\u200b"}
                </span>
              );
            return (
              <span key={i} className="blk" data-kind={b.kind} data-indent={depth || undefined} data-checked={b.checked ? "" : undefined} data-n={rows[i]?.n}>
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
 * rows change or a size does. `at`: the one block the caret, or what is selected, is in. `made`: the table, HTML or example this person just made, which takes
 * the keyboard. `ran`, `onRun`: a sandbox page's files as they run, and what runs them.
 */
function Drawn({ editor, root, blocks, at, canEdit, made, ran, onRun, onAnnotate, say }: { onAnnotate: (id: string) => void; ran: Ran | undefined; onRun: () => void; editor: Editor | undefined; root: { current: HTMLDivElement | null }; blocks: Block[]; at?: string; canEdit: boolean; made?: string; say: (text: string, problem?: boolean) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const dark = useDark();
  const place = () => {
    if (!layer.current) return;
    const over: { el: HTMLElement; row: HTMLElement }[] = [];
    const flagged = new Set(editor?.flagged?.runs.flat());
    for (const el of layer.current.children as HTMLCollectionOf<HTMLElement>) {
      const row = editor?.el(el.dataset.for!);
      el.hidden = !row;
      if (!row) continue;
      if (el.dataset.view && row.dataset.view !== el.dataset.view) row.dataset.view = el.dataset.view;
      over.push({ el, row });
      // Said of what is drawn, as the block's own row has nothing in it. Words that are in their row have it there (editor.ts).
      const kind = el.dataset.kind as Kind;
      const said = { role: "group", "aria-label": KINDS.find((k) => k.kind === kind)!.label, "aria-description": "Changed by the assistant" };
      for (const [name, value] of Object.entries(said)) SOLIDS.includes(kind) && flagged.has(el.dataset.for!) ? el.setAttribute(name, value) : el.removeAttribute(name);
    }
    // All are read, then all written: each read after a write has the browser lay the page out again. With no rows yet, none is read.
    const base = over.length ? layer.current.getBoundingClientRect() : undefined;
    // Behind a sandbox page's Code tab nothing has a size: the blocks keep the ones they had.
    if (!base?.width) return;
    const widths = over.map(({ row }) => row.offsetWidth);
    // A callout's icon is on the side its words start on.
    const ways = over.map(({ el, row }) => (el.dataset.kind === "callout" ? getComputedStyle(row).direction : ""));
    over.forEach(({ el }, i) => ((el.style.width = `${widths[i]}px`), ways[i] && (el.dir = ways[i]!)));
    // A table is as high as its rows make it, at the width its block has: the block takes that height, as a sandbox's takes its card's. An equation
    // tells its block how high it is, and the block keeps that room over its LaTeX (styles.css).
    const heights = over.map(({ el }) => `${el.offsetHeight}px`);
    over.forEach(({ el, row }, i) => {
      const high = heights[i]!;
      if ((el.dataset.kind === "table" || el.dataset.kind === "sandbox" || el.dataset.kind === "grid" || el.dataset.kind === "example" || el.dataset.kind === "media") && row.style.height !== high) row.style.height = high;
      if (el.dataset.kind === "math" && row.style.getPropertyValue("--drawn") !== high) row.style.setProperty("--drawn", high);
    });
    const boxes = over.map(({ row }) => row.getBoundingClientRect());
    over.forEach(({ el }, i) => Object.assign(el.style, { top: `${boxes[i]!.top - base.top}px`, left: `${boxes[i]!.left - base.left}px` }));
  };
  usePlaced(root, place);
  // What sizes itself: a table by its rows, an equation by what it draws.
  const tables = blocks.flatMap((b) => (b.kind === "table" || b.kind === "grid" || b.kind === "example" || b.kind === "media" || b.kind === "math" ? b.id : [])).join(" ");
  useEffect(() => {
    if (!root.current) return;
    const size = new ResizeObserver(place);
    for (const el of layer.current!.querySelectorAll(':scope > :is([data-kind="table"], [data-kind="grid"], [data-kind="example"], [data-kind="media"], [data-kind="math"])')) size.observe(el);
    // On paper a wide table wraps, and is higher.
    const paper = matchMedia("print");
    paper.addEventListener("change", place);
    return () => (size.disconnect(), paper.removeEventListener("change", place));
  }, [editor, tables]);
  return (
    <div ref={layer} className="drawn">
      {blocks.map((b) =>
        b.kind === "sandbox" ? (
          <Sandbox key={b.id} id={b.id} text={b.text} canEdit={canEdit} dark={dark} place={place} onAnnotate={canEdit ? () => onAnnotate(b.id) : undefined} onWrite={(text) => !!editor?.write(b.id, text)} onProblem={(text) => say(text, true)} />
        ) : b.kind === "grid" ? (
          <div key={b.id} className="drawn-grid" data-for={b.id} data-kind="grid">
            <DocGrid text={b.text} ids={b.boxIds ?? withIds(b).boxIds!} canEdit={canEdit} focus={b.id === made} dark={dark} onRemove={() => editor?.remove([b.id])} onWrite={(text, boxIds) => !!editor?.write(b.id, text, { boxIds })} onProblem={(text) => say(text, true)} />
          </div>
        ) : b.kind === "example" ? (
          <div key={b.id} className="drawn-example" data-for={b.id} data-kind="example">
            <Example id={b.id} text={b.text} ran={ran} canEdit={canEdit} dark={dark} focus={b.id === made} onRun={onRun} onWrite={(text) => !!editor?.write(b.id, text)} onProblem={(text) => say(text, true)} />
          </div>
        ) : b.kind === "media" ? (
          <MediaBlock key={b.id} id={b.id} text={b.text} canEdit={canEdit} place={place} onProblem={(text) => say(text, true)} />
        ) : b.kind === "app" ? (
          <AppPage key={b.id} id={b.id} text={b.text} place={place} />
        ) : b.kind === "math" ? (
          <MathBlock key={b.id} id={b.id} tex={b.text} editing={canEdit && b.id === at} onEdit={canEdit ? () => editor?.into(b.id) : undefined} place={place} />
        ) : b.kind === "callout" ? (
          <CalloutMark key={b.id} block={b} onPick={canEdit ? (icon) => editor?.look([b.id], { icon: icon || undefined }) : undefined} />
        ) : (
          b.kind === "table" && (
            <div key={b.id} className="drawn-table" data-for={b.id} data-kind="table">
              <DocTable id={b.id} text={b.text} ids={b.ids} editor={editor} canEdit={canEdit} focus={b.id === made} say={say} />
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
        <Pop label="Callout icon" align="start" tip="Change icon" trigger={<button type="button" className="callout-icon on-paper" aria-label={icon ? `Callout icon: ${iconSaid(icon)}` : "Callout icon"}>{mark}</button>}>
          {(close) => <IconPicker value={icon} onPick={(to) => (close(), onPick(to))} />}
        </Pop>
      ) : (
        <span className="callout-icon">{mark}</span>
      )}
    </div>
  );
}

/**
 * Someone the page is shared with: their name and picture where Alto gives them, and whether they are this page's own
 * person. `color`: theirs among those who have it open now; without one they haven't.
 */
type Person = { id: string; name?: string; image?: string; color?: string; write: boolean; owner?: boolean; me: boolean };
/** Some of the page's people, by name, each with what they can do. */
const PeopleList = ({ name, people }: { name: string; people: Person[] }) =>
  people.length > 0 && (
    <section className="panel-part">
      <div className="panel-name">
        <h3>{name}</h3>
      </div>
      <ul className="here-list">
        {people.map((p) => (
          <li key={p.id}>
            <Face person={p} size={28} />
            <span className="here-name">{p.me ? (p.name ? `${p.name} (you)` : "You") : (p.name ?? "Someone")}</span>
            <small>{p.owner ? "Owner" : p.write ? "Can edit" : "View only"}</small>
          </li>
        ))}
      </ul>
    </section>
  );

/** What Settings says about a page: how long it is, and who made it when. */
function factsOf(page: State, blocks: Block[], author: { name?: string; me: boolean } | undefined): [string, string][] {
  const words = blockWords(blocks).trim();
  const n = wordList(words).length;
  const said = (count: number) => count.toLocaleString();
  return [
    ["Words", said(n)],
    ["Characters", said([...words].length)],
    ["Blocks", said(blocks.length)],
    ["Time to read", n ? `${Math.max(1, Math.round(n / 230))} min` : "None yet"],
    ...(page.created ? ([["Made", WHEN.format(page.created)]] as [string, string][]) : []),
    ...(author ? ([["By", author.name ?? (author.me ? "You" : "Someone")]] as [string, string][]) : []),
  ];
}

/**
 * A person's face: their picture or their initials, or a figure for as long as Alto hasn't said who they are, with a
 * dot at its foot in their color while they are here.
 */
const Face = ({ person, size }: { person: Person; size: number }) => (
  <span className="face" data-away={!person.color || undefined} style={{ "--color": person.color } as CSSProperties}>
    <Avatar name={person.name} image={person.image} icon={person.name || person.image ? undefined : UserIcon} size={size} />
  </span>
);

/** Over a sandbox page's writing while a comment's block is picked: the one under the pointer is marked, and a press takes it. Escape puts it away. */
function Annotate({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [over, setOver] = useState<{ id: string; style: CSSProperties }>();
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  /** The block at the pointer: a drawn one says whose it is, as for the grip. */
  const find = (e: ReactPointerEvent) => {
    const sheet = e.currentTarget.parentElement!;
    const hit = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest<HTMLElement>("[data-for], .blk[data-id]")).find((el) => el && sheet.contains(el));
    const id = hit?.dataset.for ?? hit?.dataset.id;
    if (!hit || !id) return setOver(undefined);
    const [box, base] = [hit.getBoundingClientRect(), e.currentTarget.getBoundingClientRect()];
    setOver({ id, style: { top: box.top - base.top, left: box.left - base.left - 6, width: box.width + 12, height: box.height } });
  };
  return (
    <div className="annotate" onPointerMove={find} onPointerDown={(e) => (e.stopPropagation(), e.preventDefault(), find(e))} onPointerLeave={() => setOver(undefined)} onClick={() => over && onPick(over.id)}>
      {over && <span style={over.style} />}
    </div>
  );
}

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

/** What became of an edit: whether the page's file has it, and the paths of its files that don't hold what it made of them. */
type Sent = { ok: boolean; missed: string[] };

/**
 * `say`: a line for the person, about what was just done or, as a `problem`, what went wrong. `onDuplicate`, `onDelete`:
 * what the page's menu does with the file itself. `onMake`: a new page that starts as this edit, opened in its tab.
 * `owned`: the file is this person's own. `onNamed`: how the title and the file's name are now (named.ts). `onShare`: Alto's Share sheet, which the button at the bar's end opens.
 * `onChange`: an edit to one of the person's pages, this one or another (its pin, the page it is under). `people`: who
 * has the page open now, this person first. `away`: the others it is shared with. `offline`: the page is a copy whose file
 * can't be reached (KeptPage), so what the calls do isn't offered.
 */
function Sheet({ file, state, moved, canEdit, offline, owned, people, away, members, onMembers, cursors, onWhere, author, who, self, send, onNamed, onComment, onResolve, onUncomment, onRecomment, onReact, say, onDuplicate, onDelete, onMake, onChange, onShare, editor: held }: { file: string; state: State; moved?: (id: string) => SawMove; canEdit: boolean; offline?: boolean; owned: boolean; people: Person[]; away: Person[]; members?: LiveWorkerProfile[]; onMembers: () => void; cursors: Cursor[]; onWhere: (where: Where | undefined) => void; author?: { name?: string; image?: string; me: boolean }; who: (author: string) => Writer; self: Writer; send: (edit: Edit, assistant?: boolean) => Promise<Sent>; onNamed: (now: Named, seen: Seen) => Promise<boolean>; onComment: (comment: CommentInput) => void; onResolve: (id: string, resolved: boolean) => void; onUncomment: (id: string, saw: string[], revs: Record<string, string>) => void; onRecomment: (edit: CommentEdit) => void; onReact: (id: string, reaction: string) => void; say: (text: string, problem?: boolean) => void; onDuplicate: () => void; onDelete: () => void; onMake: (edit: Edit) => void; onChange: (actor: string, edit: Edit) => Promise<unknown>; onShare: () => void; editor: { current: Editor | undefined } }) {
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLTextAreaElement>(null);
  /** The key that took the caret up to the title may still be held: it deletes nothing there, that takes a new press. */
  const heldUp = useRef(false);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The title was typed in, and its field isn't left yet. */
  const [retitling, setRetitling] = useState(false);
  /** Which row of the "/" menu the keys are on. */
  const [row, setRow] = useState(0);
  /** What outside Pages there is to link to. `ask`: the person hasn't been asked for the names. */
  const [linkable, setLinkable] = useState<{ all?: Linkable[]; ask?: boolean; problem?: string }>();
  /** A popup of the marks' pill is open: the pill stays while the focus is in it. */
  const [busy, setBusy] = useState(false);
  /** The button is down in the page: the marks wait until the selection is made. */
  const [dragging, setDragging] = useState(false);
  /** The block under the pointer. */
  const [grip, setGrip] = useState<string>();
  const [gripOpen, setGripOpen] = useState(false);
  /** Where the mouse last went down: a drag of the text that ends beside it is a click there too. */
  const pressed = useRef<EventTarget>(null);
  /** A block being dragged by its grip: where it would land. */
  const [drop, setDrop] = useState<{ id: string; after: string | null; top: number; left: number; width: number }>();
  const name = useAppName();
  // A shell that draws the app's mark itself (an app open by itself has its menu under it, at the top left) has the icon on the
  // screen already: the app's own button stays away, and its panel opens from the page's menu.
  const [marked, setMarked] = useState(false);
  useEffect(() => void alto.markSpace().then((px) => setMarked(px > 0), () => {}), []);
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
  useLayoutEffect(() => void paper(state.look), [state.look.paper]);
  /** The panel at the page's right: its settings, its people, or its comments. One at a time. */
  const [side, setSide] = useState(() => openKept().side);
  /**
   * The panel at the page's left, one at a time: the person's pages, or the app's own info. It can stay open beside the
   * one at the right. In a narrow window a panel is a sheet over the page's foot, and there is room for one: opening
   * either side puts the other away.
   */
  const [left, setLeft] = useState(() => openKept().left);
  const listing = left === "pages";
  /** How wide the person made each panel, by its edge. */
  const [widths, setWidths] = useState(() => openKept().widths ?? {});
  const across = useAcross();
  const tight = useNarrow();
  useEffect(() => {
    try {
      localStorage.setItem(OPEN, JSON.stringify({ left, side, widths } satisfies Open));
    } catch {
      // They are as they are until the page closes.
    }
  }, [left, side, widths]);
  // Two that were open in a wide window come back in a narrow one, where there is room for one sheet: the left one stays.
  useEffect(() => {
    if (tight && left && side) setSide(undefined);
  }, [tight, left, side]);
  const ready = useAltoReady();
  const earlier = useEarlierChats(file);
  const show = (to: typeof side) => {
    setSide(to);
    if (to && tight) setLeft(undefined);
  };
  const showLeft = (to: typeof left) => (setLeft(to), tight && to && setSide(undefined));
  /** A panel's width beside the page, with what the panel across takes: as it was made, for as long as the page keeps some room. */
  const sizeOf = (name: PanelName, beside: number) => {
    const [usually, top] = PANELS[name];
    const most = Math.max(LEAST, Math.min(top, across - MIDDLE - beside));
    return { width: Math.min(widths[name] ?? usually, most), usually: Math.min(usually, most), most, onWidth: (to: number) => setWidths((was) => ({ ...was, [name]: to })) };
  };
  const leftSize = sizeOf(left ?? "pages", 0);
  const beside = left ? leftSize.width + 16 : 0;
  const sideSize = sizeOf(side ?? "settings", beside);
  // On the document: the page, the app's button and Ask Alto all make room for the panels (styles.css).
  useLayoutEffect(() => {
    document.documentElement.style.setProperty("--left-width", `${leftSize.width}px`);
    document.documentElement.style.setProperty("--side-width", `${sideSize.width}px`);
  }, [leftSize.width, sideSize.width]);
  // And which are open. A rule that looks for it on the page beside them (.page ~) has Chrome style the whole page again each
  // time an element comes or goes there, once it has math: the browser's own rules for that end in any sibling.
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    if (left) dataset.left = left;
    if (side) dataset.panel = side;
    return () => void (delete dataset.left, delete dataset.panel);
  }, [left, side]);
  const settings = side === "settings";
  /** The threads of comments, each by its first, and the one whose card is open on the page. A thread that is gone since has no card. */
  const firsts = state.comments.filter((c) => !c.parent);
  const [thread, setThread] = useState<string>();
  const opened = firsts.find((c) => c.id === thread);
  /** The words a new thread is being written about: what was selected when Comment was chosen. Its card is at them. */
  const [about, setAbout] = useState<Quoted>();
  /** The Comments panel's search is open. */
  const [finding, setFinding] = useState(false);
  /** The search is open (find.tsx). Its button opens out to it, or in a narrow bar has it under the bar. */
  const [seeking, setSeeking] = useState(false);
  const searching = <IconButton icon={Search01Icon} label="Find in page" on={seeking} onClick={() => setSeeking(!seeking)} />;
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
    // Blocks stay picked, and the page has the focus from the bar's button, which goes: the comment gives it back to the page.
    if (chosen!.whole) root.current?.focus({ preventScroll: true });
    // The words are marked as the comment's now, in place of the selection and its bar.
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
  /** A dialog that cleared or filled the page closes into its words, where ⌘Z takes that back. Not on a touch screen, where it would bring up the keyboard. */
  const toWords = useRef(false);
  const intoWords = () => (toWords.current && !coarse.matches ? root.current : null);
  /** The templates' dialog: for this page (it is filled while it is empty), or for a new one whatever is on this one. */
  const [templates, setTemplates] = useState<false | "here" | "new">(false);
  /** The day in the words whose calendar is open. */
  const [dating, setDating] = useState<string>();
  /** The person's pages are shown to link to one, where the caret is. */
  const [linking, setLinking] = useState(false);
  /** Opens what a link goes to: another page in Alto, by its file, or an address in a new tab. */
  const openLink = async (href: string) => {
    if (isTag(href)) return;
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
  /** The table or HTML this person just made from the "/" menu: the keyboard starts in it. */
  const [made, setMade] = useState<string>();
  // Once it is drawn that is used up: another put in its place later, by the same id, isn't theirs.
  useEffect(() => {
    if (made && state.blocks[made]) setMade(undefined);
  }, [made, state.blocks]);
  /** The person's pages, for the menu's Pages: read again each time the menu opens. */
  const [paging, setPaging] = useState(false);
  const listed = usePages(paging || linking);
  const linkPages = laid(listed, file);
  // A page inside another names the pages it is inside: they are read again as it opens, so the names are as they are now.
  useEffect(() => {
    if (state.parent) listed.reload();
  }, [state.parent, listed.reload]);
  const trail = ancestors(listed.pages, state.parent, file);
  // From anywhere on the page, in its words too: the list of commands opens, and the theme turns to the other one. A
  // viewer's words never have the keyboard, so their ⌘A would take the buttons too, and the tables ahead of the words.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // Tab sets a list's row in, so it can't lead to the bar over the words there.
      if (e.key === "F10" && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        const first = document.querySelector<HTMLElement>(".marks button");
        if (!first) return;
        e.preventDefault();
        return first.focus();
      }
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      if (e.key === "/") void (e.repeat || setCommands((open) => !open));
      else if (shortcutKey(e) === "d" && !e.repeat) setDark(!isDark());
      else if (shortcutKey(e) === "a" && root.current!.contentEditable === "false" && root.current!.checkVisibility() && !(e.target as Element).closest("input, textarea, [contenteditable='true'], [role='dialog']")) getSelection()!.selectAllChildren(root.current!);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key, true);
    return () => removeEventListener("keydown", key, true);
  }, []);

  const blocks = state.order.flatMap((id) => state.blocks[id] ?? []);
  const editor = held.current;
  const flagged = canEdit ? editor?.flagged : undefined;
  const find = <Find root={root} blocks={blocks} el={(id) => editor?.el(id)} mine={() => editor?.mine} onClose={() => setSeeking(false)} />;
  /** A sandbox page's files, the same list for as long as they hold the same. */
  const code = JSON.stringify(state.files);
  const files = useMemo(() => Object.entries(state.files).map(([path, text]) => ({ path, text })), [code]);
  const project = files.length > 0;
  /** Its Code tab is open. It closes with its files gone, by an undo say. */
  const [coding, setCoding] = useState(false);
  if (coding && !project) setCoding(false);
  /** How far down its writing was as the tab opened, for the way back. */
  const depth = useRef(0);
  /** What runs of them once Run is pressed (runs.ts). */
  const [backs, wentBack] = useState(0);
  const [runs] = useState(() => new Runs(() => wentBack((n) => n + 1)));
  /** To its Code tab, or back. A page that runs goes on with what the person typed there; what somebody else changed waits for Run. `start`: it runs from now on. */
  const turn = (code: boolean, start = false) => {
    // With what was typed last in them, which may still be on its way: read before the tab goes, and its fields with it.
    typeLast();
    setAnnotating(false);
    if (code) depth.current = root.current!.closest(".page")!.scrollTop;
    setCoding(code);
    if (start) {
      const now = files.map((f) => ({ ...f, text: unsaved.get(f.path)?.text ?? f.text }));
      runs.run(now);
      setRan({ files: now, examples: new Map(blocks.flatMap((b) => (b.kind === "example" ? [[b.id, b.text] as const] : []))) });
    } else if (!code) runNow();
  };
  const typeLast = () => {
    for (const [path, { text, from }] of unsaved) if (path in state.files) runs.type(path, text, from());
  };
  /** What runs is as this person has it by now. While they are in the Code tab the page goes on as it was. */
  const runNow = () => {
    const next = runs.files(files);
    setRan((now) => (now && !sameFiles(now.files, next) ? { ...now, files: next } : now));
  };
  useEffect(() => {
    if (!coding) runNow();
  }, [code, backs]);
  useLayoutEffect(() => {
    if (editor) root.current!.closest(".page")!.scrollTop = coding ? 0 : depth.current;
  }, [coding]);
  /** The person is picking the block a comment is to be about; how wide its examples are drawn. */
  const [annotating, setAnnotating] = useState(false);
  const [device, setDevice] = useState<number>();
  const annotate = (block: string) => (setAnnotating(false), setThread(undefined), setAbout({ block }));
  /** Its files as they run since Run was pressed: no example runs before. */
  const [ran, setRan] = useState<Ran>();
  const edited = useMemo(() => !!ran && !sameFiles(ran.files, files), [ran, files]);
  const run = () => turn(false, true);
  /** The files this person took away here, or renamed: what was last typed in one doesn't bring it back. */
  const [taken] = useState(() => new Set<string>());
  /** The files as last drawn: a field that goes saves from the draw before, which still has the file that was taken away. */
  const there = useRef(state.files);
  there.current = state.files;
  /** What was typed in them that the page refuses. */
  const words = useUnsaved("pages", file);
  /** What was typed about its skill that the file doesn't have. Apart from the files', where a path could be any name. */
  const skills = useUnsaved("pages.skill", file);
  const keepsSkill = useMemo(() => (canEdit ? skills.of("skill") : undefined), [canEdit, skills]);
  /** Saves what was typed in one of its files, over `from`. */
  const retype = async (path: string, text: string, from: string) => {
    if (taken.has(path) && !(path in there.current)) return true;
    const answer = send({ files: { [path]: text }, filesFrom: { [path]: from } });
    runs.type(path, text, from, answer.then((sent) => sent.missed));
    return (await answer).ok;
  };
  /** The answer to the edit the editor handed on last. */
  const handed = useRef<Missed>(undefined);
  /** Takes its files as they were just made, one added, renamed or deleted: a step the page's Undo knows. */
  const rewrite = (made: SandboxFile[]) => {
    const changed = { ...Object.fromEntries(files.filter((f) => !made.some((m) => m.path === f.path)).map((f) => [f.path, null])), ...Object.fromEntries(made.filter((m) => state.files[m.path] !== m.text).map((m) => [m.path, m.text])) };
    const edit: Edit = { files: changed, filesFrom: filesFrom(changed, state.files) };
    try {
      readEdit(edit, state);
    } catch (e) {
      say(errorText(e), true);
      return false;
    }
    for (const [path, text] of Object.entries(changed)) text === null ? (taken.add(path), words.of(path).keep(undefined)) : taken.delete(path);
    // Undo brings one back with what was typed in it last, which may not have been sent yet.
    const typed = Object.fromEntries([...unsaved].flatMap(([path, { text }]) => (changed[path] === null ? [[path, text]] : [])));
    const was = { ...state.files, ...typed };
    typeLast();
    handed.current = undefined;
    editor?.edit(edit, { ...state, files: was }, "person");
    if (handed.current) runs.change(changed, was, handed.current);
    return true;
  };
  const slash = canEdit ? editor?.slash : undefined;
  // An app's page can't be picked here yet: an agent's edit makes one, or an app fence in pasted Markdown.
  // A sandbox page's components are rows of it, each an example that starts with its name.
  const components = slash && project ? componentsOf(files).map(({ name, path }) => ({ kind: "example" as const, label: name, icon: ComponentIcon, about: `From ${path}`, group: "Components" as const, find: "example component", text: `<${name} />` })) : [];
  const offered = [...components, ...KINDS, ...DOES.filter((d) => ready || d.kind !== "assistant")].sort((a, b) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group));
  type Offer = ((typeof DOES)[number] | (typeof KINDS)[number] | Tag) & { text?: string; href?: string };
  const typed = slash?.sign === "@" ? slash.query.trim().toLowerCase() : undefined;
  /** What outside Pages there is to link to, by name. `ask`: Alto may ask the person now. */
  const readLinkable = useCallback(
    (ask: boolean) =>
      void alto.files.links({ ask }).then(
        (all) => setLinkable({ all }),
        (e: unknown) => setLinkable((was) => (e instanceof CloudError && e.code === "not-asked" ? { ask: true } : { all: was?.all, problem: errorText(e) })),
      ),
    [],
  );
  const tags = useTags(typed, { file, self: self.id, members, onMembers, listed, linkable, onLinkable: readLinkable });
  const found: Offer[] = typed !== undefined ? tags.found : slash ? offered.filter((k) => k.kind !== "app" && k.kind !== "media" && (k.kind !== "example" || project) && nameMatch(`${k.label} ${k.kind} ${k.find}`, slash.query) !== undefined) : [];
  /** A row of the "/" or "@" menu, picked: a block of its kind, a name in the words, or what the page does, with the sign taken out first. */
  const choose = (k: Offer) => {
    if (k.kind === "tag") return held.current?.tag(k.href!, k.text!);
    if (k.kind === "share") return (held.current?.pick(), onShare());
    if (k.kind === "names") return tags.names();
    // A new table is three columns of headings over two rows, and takes the keyboard.
    if (k.kind === "table") return setMade(held.current?.pick("table", tableText([["", "", ""], ["", "", ""], ["", "", ""]])));
    // HTML starts as one empty box, with the keyboard in its code.
    if (k.kind === "grid") return setMade(held.current?.pick("grid", gridText([[{ name: "", html: "" }]])));
    // An example starts on its code, with the keyboard in it.
    if (k.kind === "example") return setMade(held.current?.pick("example", k.text ?? ""));
    if (k.kind === "mention") return (tags.start(k.label as "Files" | "Pages" | "Chats"), held.current?.mention());
    if (!DOES.some((d) => d.kind === k.kind)) return void held.current?.pick(k.kind as Kind, k.kind === "sandbox" ? STARTER : "");
    const line = slash!.id;
    held.current?.pick();
    if (k.kind in TAKES) {
      const input = filePicker.current!;
      putAt.current = line;
      input.accept = TAKES[k.kind as keyof typeof TAKES];
      input.click();
    } else if (k.kind === "highlight") held.current?.highlight(line);
    else if (k.kind === "comment") {
      const words = held.current?.held.find((b) => b.id === line)?.text ?? "";
      setThread(undefined);
      setAbout({ block: line, quote: plain(fromMarkdown(words)).replace(/\s+/g, " ").trim().slice(0, COMMENTS.quote) });
    } else if (k.kind === "templates") setTemplates("here");
    else if (k.kind === "link") (listed.reload(), setLinking(true));
    else if (k.kind === "assistant") alto.experimental.assistant.open();
    else onMake({ parent: file });
  };
  const at = Math.min(row, found.length - 1);
  /** The "/" or "@" menu has something to show. A tab of "@" may be empty while another isn't. */
  const offering = typed === undefined ? found.length > 0 : tags.any;
  /** The sections of the "/" menu that have a row now. */
  const sections = GROUPS.filter((group) => found.some((k) => k.group === group));

  const problem = (e: unknown) => say(errorText(e), true);
  // What the editor asks of the page reads the page as it is now.
  const now = { state, moved, send, problem, found, at, slash, offering, tags, choose, openLink };
  const latest = useRef(now);
  latest.current = now;

  useLayoutEffect(() => {
    const made = new Editor(root.current!, {
      id: newId,
      page: () => latest.current.state,
      moved: (id) => latest.current.moved?.(id) ?? sawMove(),
      onChange(edit, undone, assistant) {
        const missed = latest.current.send(edit, assistant).then((sent) => sent.missed);
        if (undone && edit.files) runs.undo(edit.files, undone.files, missed);
        else handed.current = missed;
      },
      onPicture(src) {
        const [head, body] = src.split(",");
        const type = head!.slice(5, -7);
        const read = atob(body!);
        const bytes = new Uint8Array(read.length);
        for (let i = 0; i < read.length; i++) bytes[i] = read.charCodeAt(i);
        const media = pageFiles.hold(new File([bytes], `Picture.${type.slice(6)}`, { type }));
        void pageFiles.send(media.id);
        return mediaText({ ...media, ...sidesIn(bytes) });
      },
      onCopyFiles: (texts) => noteFiles(file, texts),
      onPasteFiles: (texts, note) => pageFiles.bring(texts, note, (e) => latest.current.problem(e)),
      onProblem: (e) => latest.current.problem(e),
      onSelect: redraw,
      onKey(e) {
        const { found, at, slash, offering, tags, choose } = latest.current;
        return !!slash && offering && menuKey(e, { rows: found, at, onAt: setRow, onPick: choose, onTab: slash.sign === "@" ? tags.next : undefined, onClose: () => made.dismiss() });
      },
      offered: () => latest.current.offering || latest.current.tags.waiting,
      onTop() {
        const field = title.current!;
        heldUp.current = true;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
      },
      onOpen: (href) => latest.current.openLink(href),
      onDate: setDating,
      onLink: () => document.querySelector<HTMLElement>("[data-link]")?.click(),
    });
    held.current = made;
    redraw();
    return () => made.destroy();
  }, [held]);
  // After every draw: the editor takes the file's blocks, and keeps its own where they are the same.
  const table = tableAt();
  useLayoutEffect(() => {
    held.current?.editable(canEdit);
    held.current?.set(blocks, false, table);
  });
  useLayoutEffect(() => (editor && !coding ? keepScroll(file, root.current!.closest(".page")!) : undefined), [!editor, coding]);
  useEffect(() => setRow(0), [slash?.query, tags.tab]);
  useEffect(() => {
    const up = () => setDragging(false);
    addEventListener("pointerup", up);
    addEventListener("resize", redraw);
    return () => (removeEventListener("pointerup", up), removeEventListener("resize", redraw));
  }, []);
  useNamed({ file, title: state.title, mine: owned && canEdit && !shownInside(), typing: retitling, app: name, named: state.named, keep: onNamed, say });

  // The title is as high as its words: the styles size it (field-sizing), and where a browser can't, it is measured
  // here, only when its words or the window's width change. Measuring it means making it short for a moment, which
  // moves everything under it: done on every draw, a page being scrolled shook.
  const { value: shown, ...titled } = useSharedDraft(state.title, async (title, titleFrom) => (await send({ title, titleFrom })).ok, { line: true });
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
        // On a sandbox page's Code tab there is nothing of the writing to measure.
        if (!root.current?.offsetWidth) return;
        try {
          localStorage.setItem(shapeKey(file), JSON.stringify(measured(root.current!.closest<HTMLElement>(".sheet")!, canEdit && (!state.icon || !state.cover || !state.details), state.look)));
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
  // Blocks picked whole have the pill too, once the band that picks them is drawn; a block's own menu is its grip's.
  const whole = !!chosen?.whole;
  // Where this person is in the page goes to the file as it changes, for the others' pages to draw (peers.tsx).
  const pickedWhole = whole ? chosen!.ids.join(" ") : "";
  useEffect(() => {
    // Until there is an editor the page is drawn once more, at once: reading anything of it has the browser lay it out for nothing.
    if (!editor) return;
    const tell = () => onWhere(whereNow(root.current, pickedWhole ? pickedWhole.split(" ") : []));
    tell();
    document.addEventListener("selectionchange", tell);
    return () => document.removeEventListener("selectionchange", tell);
  }, [onWhere, pickedWhole, editor]);
  const pickedIds = whole && new Set(chosen!.ids);
  const picked = pickedIds ? blocks.filter((b) => pickedIds.has(b.id)) : [];
  const turned = whole ? picked.filter((b) => !SOLIDS.includes(b.kind)).map((b) => b.id) : chosen?.ids;
  const worded = !whole || picked.some((b) => !CODES.includes(b.kind) && !SOLIDS.includes(b.kind));
  // While a comment is being written about the words, they are the comment's: its card stands where their bar did.
  const marks = canEdit && !!chosen && !chosen.collapsed && !slash && !dragging && !about && (whole ? !gripOpen && !band.rect : !(chosen.kind && (CODES.includes(chosen.kind) || SOLIDS.includes(chosen.kind))));
  const link = canEdit && !!chosen?.collapsed && !!chosen.href && !isTag(chosen.href) && !offering;
  const [box, placeWords] = useAnchor(marks || link || slash ? () => editor?.rect() : undefined);
  const marking = marks && !!box;
  const linked = link && !!box;
  const [gripBox, placeGrip] = useAnchor(grip ? () => gripAt(grip) : undefined, () => setGrip(undefined));
  const dateAnchor = () => held.current?.dateAnchor();
  const place = () => {
    placeWords();
    placeGrip();
    // Losing a trigger unmounts its popup without an onOpenChange.
    if (gripOpen && !grip) setGripOpen(false);
    if (busy && !marking) setBusy(false);
  };
  usePlaced(root, place);
  const kind = KINDS.find((k) => k.kind === chosen?.kind);

  /** Over what is selected, or under it where a finger's own menu is over it; within the window either way. */
  const over = (b: DOMRect, height: number, below = coarse.matches || b.top < 96): CSSProperties => ({
    "--x": `${b.left + b.width / 2}px`,
    top: below ? Math.min(b.bottom + 8, innerHeight - height - 8) : b.top - height - 8,
  } as CSSProperties);
  /** A pill tells the styles how wide it is, so they keep it inside the window. */
  const sized = (el: HTMLElement | null) => void el?.style.setProperty("--w", `${el.offsetWidth}px`);
  const under = (b: DOMRect, height: number, width = 240): CSSProperties => ({ left: Math.max(8, Math.min(b.left, innerWidth - width - 8)), ...(innerHeight - b.bottom > height + 16 ? { top: b.bottom + 6 } : { bottom: innerHeight - b.top + 6 }) });

  function gripAt(id: string) {
    const el = editor?.el(id);
    if (!el) return;
    const style = getComputedStyle(el);
    // Cards have no line of their own. An equation's grip is beside its middle, or its first lines for a tall one.
    const drawn = { sandbox: 6, table: 6, example: 6, math: Math.min(parseFloat(style.getPropertyValue("--drawn")) || 48, 96) / 2 - 14 }[el.dataset.kind as string];
    const top = el.getBoundingClientRect().top + (drawn ?? parseFloat(style.paddingTop) + (parseFloat(style.lineHeight) - 28) / 2);
    return new DOMRect(root.current!.getBoundingClientRect().left - 30, top);
  }

  /** The block level with the pointer gets the grip, beside its first line. */
  function hover(e: ReactPointerEvent) {
    if (!canEdit || coding || e.pointerType === "touch" || narrow.matches || gripOpen || drop || e.buttons) return;
    const page = root.current!.getBoundingClientRect();
    // A table, an equation and a sandbox are drawn over their blocks: the pointer finds what is drawn, which says whose it is.
    const hit = document.elementFromPoint(page.left + 4, e.clientY);
    const over = hit?.closest<HTMLElement>("[data-for]");
    const el = over ? editor?.el(over.dataset.for!) : hit?.closest<HTMLElement>(".blk");
    setGrip(el?.dataset.id);
  }

  /** The drag that goes on: what it listens to goes with it, or with the page. */
  const dragged = useRef<AbortController>(undefined);
  useLayoutEffect(() => () => dragged.current?.abort(), []);

  /** The grip dragged: the block follows as a line where it would land, and lands there when it is let go. A drag the browser takes away, or that Escape gives up, moves nothing. */
  function drag(e: ReactPointerEvent<HTMLElement>, id: string) {
    if (e.button) return;
    const saw = moved?.(id) ?? sawMove();
    const from = e.clientY;
    const handle = e.currentTarget;
    let y = from;
    let to: typeof drop;
    let given = false;
    const aim = () => {
      const page = root.current!.getBoundingClientRect();
      const all = held.current!.blocks;
      // It lands before the first block whose middle is under the pointer.
      const next = all.findIndex((b) => {
        const r = held.current!.el(b.id)!.getBoundingClientRect();
        return y < r.top + r.height / 2;
      });
      const before = next < 0 ? undefined : held.current!.el(all[next]!.id)!.getBoundingClientRect();
      to = { id, after: (next < 0 ? all.at(-1) : all[next - 1])?.id ?? null, top: before ? before.top - 1 : page.bottom + 1, left: page.left, width: page.width };
      setDrop(to);
    };
    const move = (m: PointerEvent) => {
      if (m.pointerId !== e.pointerId) return;
      y = m.clientY;
      if (!given && (to || Math.abs(y - from) >= 5)) aim();
    };
    // A wheel moves the page under a pointer that holds still.
    const scrolled = () => void (to && !given && aim());
    const key = (k: KeyboardEvent) => {
      if (k.key !== "Escape" || !to || given) return;
      k.preventDefault();
      k.stopPropagation();
      given = true;
      setDrop(undefined);
    };
    const end = (up: PointerEvent) => {
      if (up.pointerId !== e.pointerId) return;
      dragged.current!.abort();
      if (!to) return;
      if (up.type === "pointerup") {
        // The press that ends a drag isn't one on the grip's menu.
        handle.addEventListener("click", (c) => (c.preventDefault(), c.stopPropagation()), { capture: true, once: true });
        if (!given) held.current!.move(to.id, to.after, saw);
      }
      setDrop(undefined);
      setGrip(undefined);
    };
    handle.setPointerCapture(e.pointerId);
    // A second finger on a grip gives up the first one's drag.
    dragged.current?.abort();
    setDrop(undefined);
    const { signal } = (dragged.current = new AbortController());
    // On the window: the grip is taken away where its block is deleted elsewhere.
    addEventListener("pointermove", move, { signal });
    addEventListener("pointerup", end, { signal });
    addEventListener("pointercancel", end, { signal });
    addEventListener("keydown", key, { signal, capture: true });
    root.current!.closest(".page")!.addEventListener("scroll", scrolled, { signal });
  }

  const gripped = grip ? blocks.find((b) => b.id === grip) : undefined;
  /** What the page is called where a file of it is saved. */
  const named = state.title || "Untitled";
  /** The page as Markdown. A skill's is a SKILL.md: its name, and what it does and when to use it, over its writing. */
  const markdown = (title = named) => {
    const front =
      state.skill === null
        ? ""
        : `---\nname: ${skillName(state.title)}\ndescription: ${JSON.stringify(state.skill)}\n---\n\n`;
    const heading = state.skill === null ? title : named;
    // A title is plain words: a sign in it is no mark.
    const first = heading ? toText([{ kind: "h1", text: toMarkdown([{ text: heading, marks: 0 }]) }]) + "\n\n" : "";
    return front + first + toText(blocks);
  };
  /** Nothing is written on the page: there is nothing to clear. */
  const blank = blocks.every((b) => b.kind === "text" && !b.text);
  const everyone = [...people, ...away];
  // Alto's assistant works on the page as it is now, with what this person has selected in it.
  const desk = useRef<Desk>(undefined);
  desk.current = { page: state, editor, canEdit, at: chosen?.ids ?? [], caret: !!chosen?.collapsed && !chosen.whole, members };
  const offer = useRef<ReturnType<typeof offerPage>>(undefined);
  useEffect(() => {
    if (!ready) return;
    const one = (offer.current = offerPage(() => desk.current!, canEdit));
    return () => ((offer.current = undefined), one.stop());
  }, [ready, canEdit]);
  const selected = !!chosen && !chosen.collapsed;
  const undone = !!editor?.undone;
  useEffect(() => offer.current?.tell({ selected, undone }), [ready, canEdit, selected, undone]);
  /**
   * A file of Markdown or plain text from the person's computer, as a page's writing: this page's while it is empty, or
   * a new page's (`fresh`, as the menu's New page asks). Its first heading, or its name, is the title of a page with none.
   */
  const chooser = useRef<HTMLInputElement>(null);
  /** The files the "/" menu's Image, Video, Audio and File put here, and the line they go at. */
  const filePicker = useRef<HTMLInputElement>(null);
  const putAt = useRef<string>(undefined);
  const pageFiles = useContext(Files)!;
  const onPage = () => blocks.flatMap((b) => (b.kind === "media" ? (mediaIn(b.text) ?? []) : []));
  /** The page as a web page with its pictures in it. Any other file on it is there by its name, which a notice says. */
  const webPage = async () => {
    const media = onPage();
    const pictures = new Map<string, string>();
    if (pageFiles && media.some((m) => isPicture(m) && !pageFiles.get(m.id)?.blob)) say("Getting the pictures for the web page.", false);
    await pageFiles?.pictures(media);
    for (const { id } of media.filter(isPicture)) {
      const blob = pageFiles?.get(id)?.blob;
      if (blob) pictures.set(id, await dataUrl(blob));
    }
    download(named, ".html", "text/html", toDocument(named, blocks, pictures));
    const names = [...new Set(media.filter((m) => !pictures.has(m.id)).map((m) => m.name))];
    if (names.length) say(names.length === 1 ? `${names[0]} isn't in the web page, only its name.` : `${names.length} files aren't in the web page, only their names.`);
    else if (pictures.size) say("Saved with its pictures.", false);
  };
  // A print can't wait for the pictures that weren't in sight yet: with ⌘P they are read first, and the next press prints.
  // One begun in the browser's menu says on paper which are missing (MediaBlock), and they are read for the next.
  const printing = useRef<(e?: KeyboardEvent) => void>(undefined);
  const gathering = useRef(false);
  printing.current = (e) => {
    const missing = onPage().filter((m) => {
      const held = pageFiles?.get(m.id);
      return pageFiles && isPicture(m) && !held?.url && !held?.coming && !held?.problem;
    });
    // A press while they are read prints as it is: one still uploading elsewhere can take minutes.
    if (!missing.length || (gathering.current && !e?.repeat)) return;
    e?.preventDefault();
    if (gathering.current) return;
    gathering.current = true;
    say(`Getting the pictures ready to print. Press ${MAC ? "⌘" : "Ctrl+"}P again to print without waiting.`, false);
    void pageFiles.pictures(missing).then((left) => {
      gathering.current = false;
      if (left.length) say(`${left.length === 1 ? "A picture" : `${left.length} pictures`} didn't load. The rest is ready to print.`);
      else say(`The pictures are here now. ${e ? `Press ${MAC ? "⌘" : "Ctrl+"}P again to print.` : "Print again to have them on paper."}`, false);
    });
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && shortcutKey(e) === "p" && printing.current!(e);
    const print = () => printing.current!();
    addEventListener("keydown", key);
    addEventListener("beforeprint", print);
    return () => (removeEventListener("keydown", key), removeEventListener("beforeprint", print));
  }, []);
  /** Puts files on the page, at a line: in its place where it is empty, else under it. */
  async function put(picked: File[], line: string | undefined) {
    const taken = await Promise.allSettled(picked.map((f) => pageFiles.take(f)));
    const media = taken.flatMap((t) => (t.status === "fulfilled" ? [mediaText(t.value)] : (problem(t.reason), [])));
    if (media.length) held.current?.insert("media", media, line);
  }
  // Files let go over the page, or pasted, go where they are. Left to the browser, one let go would open in the app's place.
  const putting = useRef(put);
  putting.current = put;
  useEffect(() => {
    const onPage = (e: Event) => canEdit && e.target instanceof Element && !!e.target.closest(".page") && !e.target.closest("[role=dialog], .panel, textarea, input");
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || e.defaultPrevented) return;
      e.preventDefault();
      if (!onPage(e)) e.dataTransfer.dropEffect = "none";
    };
    // Before the editor, which would take it and do nothing with it.
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files") || !onPage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      const line = held.current?.held.findLast((b) => (held.current!.el(b.id)?.getBoundingClientRect().top ?? Infinity) <= e.clientY)?.id;
      void putting.current([...e.dataTransfer.files], line);
    };
    const paste = (e: ClipboardEvent) => {
      const files = pastedFiles(e);
      if (!files.length || !onPage(e)) return;
      e.preventDefault();
      e.stopPropagation();
      void putting.current(files, held.current?.chosen()?.ids.at(-1));
    };
    addEventListener("dragover", over);
    const elsewhere = (e: DragEvent) => void (e.dataTransfer?.types.includes("Files") && e.preventDefault());
    addEventListener("drop", drop, true);
    addEventListener("drop", elsewhere);
    addEventListener("paste", paste, true);
    return () => (removeEventListener("dragover", over), removeEventListener("drop", drop, true), removeEventListener("drop", elsewhere), removeEventListener("paste", paste, true));
  }, [canEdit, held]);
  const fresh = useRef(false);
  const chooseFile = (anew: boolean) => ((fresh.current = anew), chooser.current?.click());
  async function bring(picked: File | undefined) {
    if (!picked) return;
    // The limit counts characters, and one takes at most three bytes, with a mark of three before them all.
    const text = picked.size > 3 * MAX.chars + 3 ? undefined : await textOf(picked);
    if (text === undefined || text.length > MAX.chars) return say("That file is too long for one page.");
    const skill = skillIn(text);
    const made = fromText(skill?.under ?? text);
    if (!made.length) return say("That file has no writing in it.");
    const anew = fresh.current || !blank || !canEdit;
    const first = made[0]!.kind === "h1" ? titleOf(made[0]!.text) : undefined;
    // A skill's name is its title's (skillName): a heading that would give it another stays in the writing.
    const headed = first !== undefined && (anew || !state.title) && made.length > 1 && (!skill || skillName(first) === skill.name);
    const title = headed ? first : cut(oneLine(skill?.name ?? picked.name.replace(/\.[^.]+$/, "")), MAX.title);
    const about = skill && { skill: skill.skill };
    const written = headed ? made.slice(1) : made;
    if (anew) return onMake({ title, ...about, ...diff([], written.map((b) => ({ id: newId(), ...b }))) });
    editor?.fill(written, { ...(!state.title && { title }), ...about });
  }
  /**
   * Starts a page from a template: a new one when that was asked for (the menu's New page), else this one while nothing is written on it (with the template's name and icon where
   * the page has none), else a new page, so what is written here stays.
   */
  function start(t: Template, anew = templates === "new") {
    setTemplates(false);
    toWords.current = !anew && blank && canEdit;
    if (anew || !blank || !canEdit) return onMake(fromTemplate(t));
    editor?.fill(templateBlocks(t), { ...(!state.title && { title: t.name }), ...(!state.icon && { icon: t.icon }), ...(t.skill !== undefined && { skill: t.skill }) });
  }

  useTemplateAsked(!!editor && canEdit, (name) => {
    const picked = templateNamed(name);
    if (picked && blank) start(picked, false);
  });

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
    if (!editor) return;
    const page = root.current?.closest(".page");
    const line = page && page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2 ? innerHeight : 120;
    const at = heads.filter((h) => (editor?.el(h.id)?.getBoundingClientRect().top ?? Infinity) < line).at(-1)?.id ?? heads[0]?.id;
    // The same one set again would still leave React an update after every draw: 50 in a row, as keys wait for a slow page, and it throws.
    if (at !== reading) setReading(at);
  };
  useEffect(read);
  return (
    <>
      <main
        className="page"
        {...drawnAs(prefs, state.look)}
        data-numbers={state.look.numbers && headed.length ? shallowest : undefined}
        data-panel={side}
        data-left={left}
        onPointerMove={hover}
        onPointerLeave={(e) => !gripOpen && !drop && !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".grip")) && setGrip(undefined)}
        onScroll={() => {
          place();
          if (!gripOpen && !drop) setGrip(undefined);
          read();
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest(".doc")) setDragging(true);
          else if (canEdit && !coding && (e.target === e.currentTarget || e.target === root.current!.parentElement)) band.onPointerDown(e);
        }}
        onMouseDown={(e) => {
          pressed.current = e.target;
          if (coding) return;
          // A press beside the column is a press in the text nearest to it, and one under the last block a press at its end.
          if (e.target !== e.currentTarget && e.target !== root.current!.parentElement) return;
          const column = root.current!.getBoundingClientRect();
          if (e.clientY < column.top) return;
          e.preventDefault();
          if (e.clientY > column.bottom) editor?.focus(true);
          else editor?.press(e.clientX, e.clientY, e.detail);
        }}
        onClick={(e) => {
          // A click on a picture or a file's icon, or beside any block drawn whole, picks it: a finger has no grip to delete it by.
          const on = e.target as HTMLElement;
          if (!coding && on === pressed.current && (on === e.currentTarget || on === root.current!.parentElement || on.closest(".drawn-media :is(img, .media-icon)"))) editor?.pickAt(e.clientY);
        }}
      >
        <article className={project ? "sheet is-project" : "sheet"} data-view={coding ? "code" : undefined} style={{ "--preview": device && `${device}px` } as CSSProperties}>
          {project && (
            <SandboxHead
              label="Page"
              annotating={annotating}
              width={device}
              onWidth={(px) => (turn(false), setDevice(px))}
              onAnnotate={canEdit ? () => (turn(false), closeCard(), setAnnotating(!annotating)) : undefined}
              name={state.title || "Untitled"}
              places={coding ? undefined : { all: heads, at: reading, onGo: goTo }}
              code={coding}
              edited={edited}
              running={!!ran}
              scripted
              onCode={turn}
              onRun={run}
              onStop={() => setRan(undefined)}
            />
          )}
          {project && annotating && <Annotate onPick={annotate} onClose={() => setAnnotating(false)} />}
          {coding && (
            <div className="project-code">
              <FileEditor name={file} files={files} most={PROJECT.files} canEdit={canEdit} dark={dark} onChange={rewrite} onText={retype} words={words} onProblem={(text) => say(text, true)} />
            </div>
          )}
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
                        {(close) => <Covers value={state.cover} motion={state.coverMotion} onPick={(to) => (close(), send({ cover: to }))} onMotion={(coverMotion) => send({ coverMotion })} />}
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
                      <button type="button" className="page-icon on-paper" aria-label={`Icon: ${iconSaid(icon)}`} data-pick="icon">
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
                    {(close) => <Covers value="" motion={state.coverMotion} onPick={(to) => (close(), send({ cover: to }))} onMotion={(coverMotion) => send({ coverMotion })} />}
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
            data-flagged={flagged?.title || undefined}
            aria-label="Title"
            aria-description={flagged?.title ? "Changed by the assistant" : undefined}
            placeholder="Untitled"
            spellCheck={prefs.spell}
            rows={1}
            maxLength={MAX.title}
            readOnly={!canEdit}
            {...titled}
            value={shown}
            onChange={(e) => {
              setRetitling(true);
              titled.onChange(e);
            }}
            onFocus={(e) => {
              titled.onFocus(e);
              if (renaming.current) e.currentTarget.select();
              renaming.current = false;
            }}
            onBlur={() => {
              setRetitling(false);
              titled.onBlur();
            }}
            onKeyDown={(e) => {
              const end = e.currentTarget.selectionStart === shown.length && e.currentTarget.selectionEnd === shown.length;
              const leaves = e.key === "Enter" || (e.key === "ArrowDown" && end);
              if (composing(e) || (leaves && commitFirst(e))) return;
              if (!e.repeat) heldUp.current = false;
              else if (heldUp.current && e.key === "Backspace") e.preventDefault();
              if (!leaves) return;
              e.preventDefault();
              if (e.key === "Enter" && canEdit) editor?.open();
              else editor?.focus();
            }}
          />
          <Fold open={state.skill !== null}>{state.skill !== null && <Skill name={skillName(state.title)} about={state.skill} canEdit={canEdit} unsaved={keepsSkill} onChange={async (skill, from) => (skill === null ? (editor?.edit({ skill }, state, "person"), true) : (await send({ skill, pageFrom: { skill: from } })).ok)} />}</Fold>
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
                <Tags
                  tags={state.tags}
                  most={MAX.tags}
                  long={MAX.tag}
                  onChange={canEdit ? (tags) => send({ tags }) : undefined}
                  onLeft={(left) => say(`A page holds ${MAX.tags} tags of up to ${MAX.tag} characters. ${left.length} left out: ${cut(left.join(", "), 100)}`)}
                />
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
                <Composer key={about.block} block={about.block} readOnly={!canEdit} onSend={(text) => (onComment({ id: newId(), text, ...about }), setAbout(undefined))} onClose={closeCard} />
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
          {/* What the assistant changed, until the person accepts it. */}
          {flagged && <FlagMarks root={root} el={(block) => editor?.el(block)} runs={flagged.runs} gaps={flagged.gaps} />}
          <Drawn editor={editor} root={root} blocks={blocks} at={chosen && !chosen.whole && chosen.ids.length === 1 ? chosen.ids[0] : undefined} canEdit={canEdit} made={made} ran={ran} onRun={run} onAnnotate={annotate} say={say} />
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
      {heads.length > 0 && !side && !coding && (
        <Outline
          heads={heads}
          reading={reading}
          onGo={goTo}
        />
      )}
      {/* The app's own mark, in the window's lower left corner: a press shows what the app is, in the panel at the left. Not beside a shell's mark of it (`marked`). */}
      {!marked && (
        <Tip label={`About ${name}`} side="right">
          <button type="button" className="pill app-btn" aria-label={`About ${name}`} aria-pressed={left === "about"} onClick={() => showLeft(left === "about" ? undefined : "about")}>
            <img src="/icon.svg" alt="" />
          </button>
        </Tip>
      )}
      <AltoEyes />
      <header className="bar">
        <div className="bar-side">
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
              setPaging(open);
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
              <Item icon={File01Icon} onSelect={() => void newFile().catch((e: unknown) => say(errorText(e), true))}>
                Blank page
              </Item>
              <Item icon={LayoutTemplateIcon} disabled={offline} onSelect={() => setTemplates("new")}>
                Templates
              </Item>
              <Item icon={Upload01Icon} disabled={offline} onSelect={() => chooseFile(true)}>
                Import
              </Item>
            </Sub>
            {/* Measure the rows inside the scroller. The menu can shrink the scroller while it finds room to open. */}
            <Sub icon={File01Icon} label="Pages" width={248}>
              <div className="menu-pages">
                <div ref={listed.rows.length ? holdHeight : undefined}>
                  {listed.rows.map((p) => (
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
                </div>
              </div>
              {listed.rows.length > 0 && <Line />}
              <Item icon={FileAddIcon} disabled={offline} onSelect={() => onMake({ parent: file })}>
                Add subpage
              </Item>
              <Item icon={Add01Icon} onSelect={() => void newFile().catch((e: unknown) => say(errorText(e), true))}>
                New page
              </Item>
            </Sub>
            <Line />
            {canEdit && (
              <>
                <Item icon={Undo02Icon} shortcut="mod+z" disabled={!editor?.canUndo} onSelect={() => editor?.undo()}>
                  Undo
                </Item>
                <Item icon={Redo02Icon} shortcut="mod+shift+z" disabled={!editor?.canRedo} onSelect={() => editor?.undo(true)}>
                  Redo
                </Item>
                <Line />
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
            <Item icon={Copy01Icon} disabled={offline} onSelect={onDuplicate}>
              Duplicate
            </Item>
            <Item
              icon={ClipboardIcon}
              onSelect={() =>
                void copyText(markdown(state.title)).then(
                  () => say("Copied as Markdown.", false),
                  (e: unknown) => say(errorText(e), true),
                )
              }
            >
              Copy as Markdown
            </Item>
            <Sub icon={Download01Icon} label="Download" width={188}>
              <Item end=".md" onSelect={() => download(state.skill === null ? named : "SKILL", ".md", "text/markdown", `${markdown()}\n`)}>
                {state.skill === null ? "Markdown" : "Skill"}
              </Item>
              <Item end=".html" onSelect={() => void webPage().catch((e: unknown) => say(errorText(e), true))}>
                Web page
              </Item>
              <Item end=".txt" onSelect={() => download(named, ".txt", "text/plain", `${named}\n\n${toPlain(blocks)}\n`)}>
                Plain text
              </Item>
            </Sub>
            {earlier}
            <Item icon={KeyboardIcon} shortcut="mod+/" onSelect={() => setCommands(true)}>
              Commands
            </Item>
            {marked && (
              <Item icon={InformationCircleIcon} onSelect={() => showLeft("about")}>
                About {name}
              </Item>
            )}
            <Line />
            <Item icon={Delete02Icon} danger disabled={offline} onSelect={onDelete}>
              Delete
            </Item>
          </Menu>
        </div>
        {tight && seeking && <div className="bar-find">{find}</div>}
        <div className="bar-side">
          {!tight && (
            <div className="bar-find" data-open={seeking || undefined}>
              {seeking ? find : <div className="pill">{searching}</div>}
            </div>
          )}
          {canEdit ? (
            <>
              {/* The kit's LikeButton with a pin, as Alto's own pin is: it fills with a pop as it is pinned. */}
              <div className="pill">
                <Tip label={state.pinned ? "Unpin" : "Pin"}>
                  <LikeButton icon={PinIcon} liked={state.pinned} label={state.pinned ? "Unpin page" : "Pin page"} onChange={(pinned) => send({ pinned })} />
                </Tip>
                {tight && searching}
                {commenting}
                <IconButton icon={Settings01Icon} label="Settings" on={settings} onClick={() => show(settings ? undefined : "settings")} />
              </div>
            </>
          ) : (
            <>
              <div className="pill">
                {tight && searching}
                {commenting}
                <IconButton icon={Settings01Icon} label="Settings" on={settings} onClick={() => show(settings ? undefined : "settings")} />
              </div>
              {!shownInside() && (
                <p className="pill is-words">
                  <span>View only</span>
                </p>
              )}
            </>
          )}
          {/* The page's people, and Alto's Share sheet, in one pill at the bar's end. First the faces, of who has it open
              now and then of who hasn't, which list them all in the panel beside the page; then Share, the word, or its icon
              in a narrow bar. */}
          <div className="pill share">
            {everyone.length > 0 && (
              <Tip label="People">
                <button type="button" className="faces" aria-label={`People: ${people.length} here, ${away.length} not here`} aria-pressed={side === "people"} onClick={() => (onMembers(), show(side === "people" ? undefined : "people"))}>
                  {everyone.slice(0, tight ? 2 : 3).map((p) => (
                    <Face key={p.id} person={p} size={22} />
                  ))}
                  {everyone.length > (tight ? 2 : 3) && <small>+{everyone.length - (tight ? 2 : 3)}</small>}
                </button>
              </Tip>
            )}
            <Tip label="Share">
              <button type="button" className="share-word" aria-label="Share" aria-disabled={offline || undefined} onClick={offline ? undefined : onShare}>
                {tight ? <Icon name={Share08Icon} /> : "Share"}
              </button>
            </Tip>
          </div>
        </div>
      </header>

      <Float show={!!slash && offering && !!box}>
        {() => {
          if (slash!.sign === "@") return <TagMenu tags={tags} at={at} onAt={setRow} onPick={choose} style={under(box!, 400, 360)} />;
          // After Base's DocSlashMenu: a section under its name, a hairline between two, and beside each row what it is.
          const height = Math.min(8 + found.length * 32 + sections.length * 28 + (sections.length - 1) * 9, 352);
          return (
            <div className="menu floats slash" style={under(box!, height, 320)} onMouseDown={(e) => e.preventDefault()}>
              <ScrollFade role="listbox" aria-label="Insert a block">
                <SignRows rows={found} at={at} onAt={setRow} onPick={choose} named lined />
              </ScrollFade>
            </div>
          );
        }}
      </Float>

      <Float show={marking}>
        {() => (
        <div ref={sized} className="pill floats marks" role="toolbar" aria-label={whole ? "Selected blocks" : "Selected text"} style={over(box!, 32)} onKeyDown={(e) => e.key === "Escape" && e.currentTarget.contains(e.target as Node) && editor?.back()}>
          {/* A popup of it has the keyboard, and works on what is selected. */}
          {busy && <Hold editor={editor!} />}
          {ready && (
            <button type="button" className="tb" onMouseDown={keep} onClick={() => alto.experimental.assistant.open()}>
              <Icon name={AltoLogo} />
              <span>Ask AI</span>
            </button>
          )}
          {ready && (worded || !!turned!.length) && <span className="pill-line" />}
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
              <Pop label="Link" side="bottom" focus="auto" onOpenChange={(open) => (setBusy(open), open && listed.reload())} trigger={<IconButton icon={Link02Icon} label="Link" shortcut={whole ? undefined : "mod+k"} on={!!chosen!.href} data-link />}>
                {(close) => <LinkForm href={chosen!.href} file={file} onSet={(href) => (close(), editor!.link(href))} />}
              </Pop>
              {chosen!.href && <IconButton icon={Unlink02Icon} label="Remove link" onClick={() => editor!.link(undefined)} />}
            </>
          )}
          {/* A comment about what is selected, written in a card at those words. */}
          {(ready || worded || !!turned!.length) && <span className="pill-line" />}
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

      {/* Under what the assistant changed. */}
      {flagged && !coding && !marking && (
        <Flag
          els={() => {
            const at = [...flagged.runs.flat(), ...flagged.gaps.flatMap((id) => id ?? [])];
            return at.length ? at.map((id) => editor?.el(id)) : [title.current];
          }}
          last={flagged.earlier}
          onUndo={() => editor!.refuse()}
          onAccept={() => editor!.accept()}
        />
      )}

      {/* It stays open where it was when its day is gone: somebody else may have changed it, and a pick then says why it did nothing (redate). */}
      <CalendarPop at={dating ? { day: dating, anchor: dateAnchor } : undefined} onChange={(day) => held.current?.redate(day, sayDay(day))} onClose={() => setDating(undefined)} refocus={() => root.current} />

      <Float show={linked && !marking}>
        {() => (
        <div ref={sized} className="pill floats linked" style={over(box!, 32, true)}>
          <Tip label="Open link">
            <button type="button" className="tb" onMouseDown={(e) => e.preventDefault()} onClick={() => openLink(chosen!.href!)}>
              {/* A link to a page is said by that page's name, as it is now. */}
              <Icon name={pageOf(chosen!.href) ? LinkSquare02Icon : Link02Icon} />
              <span>{pageOf(chosen!.href) ? (listed.pages?.find((p) => p.file.actor === pageOf(chosen!.href))?.title || "Untitled") : inAlto(chosen!.href) ? `Open ${inAlto(chosen!.href)}` : chosen!.href!.replace(/^https?:\/\/(www\.)?|^mailto:/, "")}</span>
            </button>
          </Tip>
          <IconButton icon={Unlink02Icon} label="Remove link" onClick={() => editor!.link(undefined)} />
        </div>
        )}
      </Float>

      {/* It stays while its block is dragged: the drag is the pointer's hold on it. */}
      <Float show={!!gripBox && !!gripped}>
        {() => (
        <div className="grip" data-away={gripOpen || undefined} style={{ top: gripBox!.top, left: gripBox!.left }} onPointerLeave={(e) => !gripOpen && !(e.relatedTarget instanceof Element && e.relatedTarget.closest(".page")) && setGrip(undefined)}>
          <Menu
            label="Block"
            width={200}
            onOpenChange={(open) => {
              setGripOpen(open);
              // The block its menu is about is picked, as the band picks one: it shows which, and the keys are about it.
              if (open) held.current?.choose([grip!]);
            }}
            trigger={<IconButton icon={DragDropVerticalIcon} label="Drag to move, press for more" side="left" onPointerDown={(e) => drag(e, grip!)} />}>
            {!SOLIDS.includes(gripped!.kind) && (
              <>
                <Sub icon={TextFontIcon} label="Turn into" width={188}>
                  <Turns checked={gripped!.kind} onTurn={(to) => editor!.turn(to, [grip!])} />
                </Sub>
                {/* A callout's ground and the color of its words: the plain one, or one of the colors, each shown as it is. Its icon is picked on the icon itself. */}
                {gripped!.kind === "callout" &&
                  (["color", "ink"] as const).map((which) => (
                    <Sub key={which} icon={which === "color" ? PaintBoardIcon : TextColorIcon} label={which === "color" ? "Background" : "Text color"} width={172}>
                      {[undefined, ...COLORS].map((name) => (
                        <Item key={name ?? "none"} media={<span className={`swatch callout-swatch is-${which}`} style={name && ({ "--c": `var(--${which === "color" ? "bg" : "tx"}-${name})` } as CSSProperties)} />} checked={gripped![which] === name} onSelect={() => editor!.look([grip!], { [which]: name })}>
                          {name ? name[0]!.toUpperCase() + name.slice(1) : "Default"}
                        </Item>
                      ))}
                    </Sub>
                  ))}
                <Line />
              </>
            )}
            <Item icon={Copy01Icon} onSelect={() => editor!.duplicate([grip!])}>
              Duplicate
            </Item>
            <Item icon={Delete02Icon} danger onSelect={() => (editor!.remove([grip!]), setGrip(undefined))}>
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
          {...leftSize}
          top="auto"
          actions={
            <>
              <IconButton icon={FileAddIcon} label="Add subpage" disabled={offline} onClick={() => onMake({ parent: file })} />
              <IconButton icon={Add01Icon} label="New page" onClick={() => void newFile().catch((e: unknown) => say(errorText(e), true))} />
            </>
          }
          onClose={() => setLeft(undefined)}
        >
          <section className="panel-part">
            <PageList here={file} offline={offline} onMake={onMake} onChange={onChange} say={say} />
          </section>
        </Panel>
      )}
      {settings && <Settings size={sideSize} page={state} facts={factsOf(state, blocks, author)} canEdit={canEdit} prefs={prefs} onEdit={(edit) => void send(edit)} onPrefs={setPrefs} onClear={blank ? undefined : () => ((toWords.current = false), setClearing(true))} onDelete={offline ? undefined : onDelete} onClose={() => setSide(undefined)} />}
      {/* The file Import reads, picked in the browser's own dialog. */}
      <input ref={chooser} type="file" accept=".md,.markdown,.txt,text/markdown,text/plain" hidden onChange={(e) => (void bring(e.target.files?.[0]).catch(problem), (e.target.value = ""))} />
      {/* And the ones the "/" menu puts on the page. */}
      <input ref={filePicker} type="file" multiple hidden onChange={(e) => (void put([...(e.target.files ?? [])], putAt.current), (e.target.value = ""))} />
      <Dialog open={!!templates} onOpenChange={(open) => !open && ((toWords.current = false), setTemplates(false))} refocus={intoWords} title="Templates" about={templates === "here" && blank && canEdit ? "Pick one to start this page with." : "Pick one to start a new page with."} width={960}>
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
      {/* The app's own info, in the panel at the left, where the pages are: one of the two at a time. */}
      {left === "about" && (
        <Panel name="App info" left {...leftSize} top="auto" onClose={() => setLeft(undefined)}>
          <About onCommands={() => setCommands(true)} say={say} />
        </Panel>
      )}
      {/* The page's threads of comments: a press goes to one on the page. */}
      {side === "comments" && (
        <Panel name="Comments" top="auto" {...sideSize} actions={<IconButton icon={Search01Icon} label="Search" on={finding} onClick={() => setFinding(!finding)} />} onClose={() => setSide(undefined)}>
          <Threads comments={state.comments} who={who} canEdit={canEdit} finding={finding} onOpen={openThread} />
        </Panel>
      )}
      {/* Everybody the page is shared with: who has it open now, then who hasn't. */}
      {side === "people" && (
        <Panel name="People" top="auto" {...sideSize} onClose={() => setSide(undefined)}>
          <PeopleList name="Here now" people={people} />
          <PeopleList name="Not here" people={away} />
          {offline && (
            <section className="panel-part">
              <p className="panel-none">Who is on this page shows once Alto reaches it.</p>
            </section>
          )}
        </Panel>
      )}
      {/* The person's pages, to link to one where the caret is: the link is that page's name. */}
      <Dialog open={linking} onOpenChange={setLinking} refocus={() => (editor?.back(), root.current)} title="Link to a page" about="Pick one of your pages. A link to it goes where you were typing." width={400}>
        {editor && <Hold editor={editor} />}
        <div
          className="link-pages is-all"
          ref={linkPages.length ? holdHeight : undefined}
          role="group"
          aria-label="Your pages"
        >
          {linkPages.map((p) => (
            <button
              key={p.file.actor}
              type="button"
              className="link-page"
              disabled={!!p.byName}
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
          {!linkPages.length && <p className="link-none">You have no other pages yet.</p>}
        </div>
      </Dialog>
      <Confirm open={clearing} onOpenChange={setClearing} title="Clear this page?" action="Clear" about={blocks} refocus={intoWords} onAction={(there) => ((toWords.current = true), editor?.remove(there.map((b) => b.id)))}>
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

/**
 * The sheet of a page that is open, drawn again only where what it shows is new. Page is drawn five times for a key: as its edit
 * goes out, is on its way, is taken and is settled, and as the file says where this person's own caret is. The calls are none of
 * that: they are made again at each of its draws, and read the page as it is when they are called.
 */
const LiveSheet = memo(Sheet, (was, now) =>
  (Object.keys(now) as (keyof typeof now)[]).every((key) => {
    if (was[key] === now[key] || typeof now[key] === "function") return true;
    if (key !== "state") return JSON.stringify(was[key]) === JSON.stringify(now[key]);
    return (Object.keys({ ...was.state, ...now.state }) as (keyof State)[]).every((field) => field === "peers" || was.state[field] === now.state[field]);
  }),
);

/** `onSettled`: the page has the file's state, or its word on why it can't come. */
export function Page({ worker, keeps, onSettled }: { worker: LiveWorker; keeps?: string; onSettled: () => void }) {
  const unsent = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => {
    if (answer && typeof answer === "object" && "skipped" in answer && answer.skipped) return true;
    if (answer || method === "named") return undefined;
    if (method === "comment" || method === "recomment") return { [params[0].id]: params[0].text };
    if (method !== "edit") return {};
    const { title, skill, put = [], files = {} } = params[0];
    return { title, skill: skill ?? undefined, ...Object.fromEntries([...put.map(({ id, text }) => [id, text]), ...Object.entries(files).map(([path, text]) => [path, text ?? undefined])]) };
  }, joinTyping);
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const [files] = useState(() => new PageFiles(worker));
  const { state: served, getState, commands, invoke, connection, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic, ...unsent.keeps });
  const [tables] = useState(() => new Map<string, Block>());
  // A file still served by a build from before pages had files, or could be skills, or tables and grids had ids, says none.
  const state = useMemo(() => served && withIdsOn({ ...served, files: served.files ?? {}, skill: served.skill ?? null, look: served.look ?? {} }, tables), [served, tables]);
  // The copy kept of the page (kept-copy.ts), where one may be: written as the file says what is on it. It shows when the
  // file can't be reached as the page opens, and goes when the file says no then (open.tsx).
  useEffect(() => void (keeps && state && keepCopy(keeps, { ...state, peers: [] })), [keeps, state]);
  /** Where this page's person is in it, as last said to the file: said again only when it moves, a moment after it does. */
  const placed = useRef<{ where?: Where; timer?: ReturnType<typeof setTimeout> }>({});
  // This page says it is here as it attaches (the host's contextChanged): `tab` is its own name for itself, so it knows
  // which of the people on the page it is. One only shown inside another page says nothing: nobody has it open there.
  const [tab] = useState(newId);
  useEffect(() => {
    if (shownInside()) return;
    try {
      setContext("default", { tab, ...(placed.current.where && { where: placed.current.where }) });
    } catch {
      // Not said: the page is on nobody's list of who is here, its own too.
    }
  }, [setContext, tab]);
  const tellWhere = useCallback(
    (where: Where | undefined) => {
      if (shownInside() || JSON.stringify(where) === JSON.stringify(placed.current.where)) return;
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
  const peers = state?.peers ?? [];
  /** Everyone the page is shared with, here now or not: read as the page opens, and again with its people and its "@" menu. */
  const [members, setMembers] = useState<LiveWorkerProfile[]>();
  const byId = useMemo(() => new Map(members?.map((m) => [m.id, m])), [members]);
  const asked = useRef<Set<string>>(undefined);
  const lastRead = useRef(0);
  const readMembers = useCallback(() => {
    const turn = ++lastRead.current;
    void worker.profiles().then(
      (all) => turn === lastRead.current && setMembers(all),
      () => turn === lastRead.current && setMembers((m) => m ?? []),
    );
  }, [worker]);
  useEffect(() => {
    if (!state) return;
    // The opening read covers this tab even when its presence arrives after the page.
    const authors = [...(state.peers ?? []).filter((p) => p.id !== tab).map((p) => p.user), state.author, ...(state.comments ?? []).map((c) => c.author)].filter(Boolean);
    const previous = asked.current;
    if (previous && authors.every((id) => byId.has(id) || previous.has(id))) return;
    asked.current = new Set(authors);
    readMembers();
  }, [state, byId, readMembers, tab]);
  /** The people here: one each however many pages they have it open in, this page's own person first. */
  const self = peers.find((p) => p.id === tab)?.user;
  me.user = self ?? "";
  /** Who wrote a comment, or the page: their name and picture as far as Alto has said, and whether they are this page's own person. */
  const who = (author: string): Writer => ({ id: author, name: byId.get(author)?.name, image: byId.get(author)?.image, me: !!author && author === self });
  const people: Person[] = [];
  for (const p of peers) if (!people.some((x) => x.id === p.user)) people.push({ ...who(p.user), color: p.color, write: p.write, owner: byId.get(p.user)?.role === "owner" });
  people.sort((a, b) => Number(b.me) - Number(a.me));
  const away: Person[] = (members ?? []).filter((m) => !people.some((p) => p.id === m.id)).map(({ id, name, image, role }) => ({ id, name, image, owner: role === "owner", write: role === "owner" || role === "editor", me: id === self }));
  /** Everyone else's place in the page: each other page it is open in, this person's own other windows too. */
  const cursors: Cursor[] = peers.filter((p) => p.id !== tab && p.where).map((p) => ({ id: p.id, name: byId.get(p.user)?.name, image: byId.get(p.user)?.image, color: p.color, where: p.where }));
  const canEdit = useCanWrite(worker);
  useLayoutEffect(() => void (files.canEdit = canEdit), [files, canEdit]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const editor = useRef<Editor>(undefined);
  const page = useRef(state);
  page.current = state;
  files.shows = (id) => Object.values(page.current?.blocks ?? {}).some((b) => b.kind === "media" && b.text.includes(id));
  useLayoutEffect(() => files.next(), [files, state?.blocks]);
  // Every edit goes to the file as it is made: the page restarts once none is on its way.
  const [sending] = useState(() => new Sending());
  const [saves] = useState(() => new CommentSaves());
  useEffect(() => saves.online(connection.status === "connected"), [saves, connection.status]);
  /** Its files that this person took away last, not brought back since. */
  const leaving = useRef(new Set<string>());
  /** One at a time: a second press while a copy is being made makes no second copy, and Alto doesn't restart the page meanwhile. */
  const busy = useRef(false);
  // A file on the page that isn't in its file yet, on its way or failed, is only here. One still read from another page comes only while this one stays.
  const uploading = () =>
    Object.values(page.current?.blocks ?? {}).some((b) => {
      const held = b.kind === "media" && files.get(mediaIn(b.text)?.id ?? "");
      return held && (held.coming || (held.blob && (held.share !== undefined || held.problem)));
    });
  // Those whose upload the lost connection ended go up once it is back, as edits do.
  useEffect(() => {
    if (connection.degraded) return;
    for (const b of Object.values(page.current?.blocks ?? {})) {
      const media = b.kind === "media" && mediaIn(b.text);
      const held = media && files.get(media.id);
      if (held && held.blob && held.problem) void files.send(media.id);
    }
  }, [connection.degraded]);
  // A comment being written is only on this page, and its field may be gone: Alto's own look lets go of such words after a while.
  useEffect(() => onRestart(() => (sending.size || busy.current || uploading() || commenting() ? false : true), () => sending.settled()), []);

  // What was written to a thread or a comment that was deleted goes with it, and a new comment with its block.
  useEffect(() => {
    if (state) for (const id of kept.keys()) if (id.split(" ").some((one) => !state.blocks[one] && !state.comments.some((c) => c.id === one))) kept.delete(id);
  }, [state?.comments, state?.blocks]);

  const settled = !!state || connection.degraded;
  useFirstContent(state ? (canEdit ? "editable" : "read-only") : connection.degraded ? "degraded" : undefined);
  // With the page's own first draw: the skeleton's end has the browser style all of it, which is then once.
  useLayoutEffect(() => void (settled && onSettled()), [settled, onSettled]);

  const said = useCallback((text: string, problem = true) => setToasts([{ id: Date.now(), text, problem }]), []);

  /**
   * Sends the file an edit. One it would refuse (a block too long) is never sent: it says why, and the editor shows the
   * file's blocks again. Undo doesn't know of it: what takes away something written goes through the editor's edit.
   * Answers whether the file has it, and which of its files don't hold what it made of them.
   */
  async function send(raw: Edit, assistant = false): Promise<Sent> {
    const now = page.current;
    const none = { ok: false, missed: Object.keys(raw.files ?? {}) };
    if (!now) return none;
    let edit: Edit;
    try {
      edit = readEdit(assistant ? raw : fromPage(raw, now), now);
    } catch (e) {
      editor.current?.set(now.order.flatMap((id) => now.blocks[id] ?? []), true);
      said(errorText(e));
      return none;
    }
    if (!Object.keys(edit).length) return { ok: true, missed: [] };
    for (const [path, text] of Object.entries(edit.files ?? {})) text === null ? leaving.current.add(path) : leaving.current.delete(path);
    return sending
      .add((assistant ? notKept<typeof commands>(invoke) : commands).edit(edit))
      .then(
        ({ skipped }) => {
          if (skipped) said("Someone changed the same part of the page, so their change stays.", false);
          const stays = Object.keys(edit.files ?? {}).filter((path) => edit.files![path] === null && leaving.current.has(path) && getState()?.files?.[path] !== undefined);
          if (stays.length) said(`Someone has changed ${stays.join(", ")} since, so ${stays.length > 1 ? "they stay" : "it stays"}.`, false);
          return { ok: true, missed: stays };
        },
        (e: unknown) => {
          said(errorText(e));
          // Not refused, the file may have it all the same.
          return { ok: false, missed: Object.keys(edit.files ?? {}).filter((path) => !carriedOut(e) || (getState()?.files?.[path] ?? null) !== edit.files![path]) };
        },
      );
  }

  /** A change to the comments, sent to the file: one it refuses says why. */
  const refused = useWordNotes();
  const commented = (sent: Promise<unknown>, words?: string) => void sent.catch((e: unknown) => refused.say({ text: errorText(e), problem: true }, words));
  const commentNow = (id: string) => getState()?.comments.find((c) => c.id === id);

  const share = useCallback(() => void alto.share().catch((e: unknown) => said(errorText(e))), []);

  /** This page's file among the person's, as Alto's file calls name it. */
  async function mine() {
    const file = (await alto.files.list()).find((f) => f.actor === worker.id);
    if (!file) throw new Error("This page isn't in your files yet. Save it first.");
    return file;
  }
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
    if (actor === worker.id) return commands.edit(page.current ? fromPage(edit, page.current) : edit);
    return reach(actor, (_, theirs) => theirs.edit(edit));
  };
  /** Another file of the person's that starts as `edit`, opened in its own tab. None is made for an edit it would refuse. */
  const make = (edit: Edit, media: Media[] = []) =>
    once(async () => {
      readEdit(edit, emptyPage());
      const { id } = await alto.liveWorkers.create("Pages");
      // A copy's pictures and files are its own. They go first: one that is cut short is an empty page, not a copy that looks whole.
      const missing = media.length ? await files.copyTo(await alto.liveWorkers.open(id), media) : [];
      await change(id, edit);
      // The copy isn't opened then: this would be said behind it.
      if (missing.length) throw new Error(`The copy lacks ${missing.length === 1 ? missing[0]!.name : `${missing.length} files (${missing.map((m) => m.name).join(", ")})`}. Keep this page: the rest is in “${edit.title}”, in your files.`);
      const made = (await alto.files.list()).find((f) => f.actor === id);
      if (!made) throw new Error(`${edit.title || "The page"} was made, but didn't open. Find it in your files.`);
      await alto.files.open(made.address);
    });
  /** A copy of what this page holds now, under the same page. Who this one is shared with, and its pin, stay with it. */
  const duplicate = () => {
    const now = page.current;
    if (!now) return;
    const { title, pinned: _pinned, created: _created, author: _author, ...metadata } = metadataOf(now);
    if (!metadata.cover) metadata.coverMotion = false;
    make(
      { ...metadata, title: cut(`${title || "Untitled"} copy`, MAX.title), ...(Object.keys(now.files).length > 0 && { files: now.files }), ...diff([], now.order.flatMap((b) => now.blocks[b] ?? [])) },
      now.order.flatMap((b) => (now.blocks[b]?.kind === "media" ? (mediaIn(now.blocks[b].text) ?? []) : [])),
    );
  };
  // Alto asks the person first, saying what Delete does to this file, and closes the page once it is gone.
  const remove = () =>
    once(async () => {
      const file = await mine();
      await alto.files.delete(file.address, { from: file.name });
    });

  return (
    <>
      {/* Until its state comes there is the skeleton (open.tsx); Waiting says why it can't come. */}
      {state ? <Files value={files}><LiveSheet file={worker.id} state={state} moved={(id) => sawMove(getState()?.blocks[id])} canEdit={canEdit} owned={worker.roles.includes("owner")} people={people} away={away} members={members} onMembers={readMembers} cursors={cursors} onWhere={tellWhere} author={state.author ? who(state.author) : undefined} who={who} self={who(self ?? "")} send={send} onNamed={(now, seen) => commands.named({ ...now, name: oneLine(now.name), title: oneLine(now.title) }, seen)} onComment={(comment) => commented(commands.comment(comment), comment.text)} onResolve={(id, resolved) => commented(commands.resolve({ id, resolved }))} onUncomment={(id, saw, revs) => commented(commands.uncomment({ id, saw, revs }))} onRecomment={(edit) => commented(sending.add(saves.save(edit, (next) => commands.recomment(next))), edit.text)} onReact={(id, reaction) => commented(commands.react({ id, reaction, give: !commentNow(id)?.reactions?.[reaction]?.includes(me.user) }))} say={said} onDuplicate={duplicate} onDelete={remove} onMake={(edit) => make(edit)} onChange={change} onShare={share} editor={editor} /></Files> : connection.degraded && <Waiting connection={connection} worker={worker} what="page" />}
      <Toasts connection={connection} canEdit={canEdit} toasts={[...unsent.toasts, ...refused.toasts, ...toasts]} onClose={(id) => (unsent.close(id), refused.close(id), setToasts((all) => all.filter((t) => t.id !== id)))} />
    </>
  );
}

/** A template as the page it makes, for a card of it on Alto's start page: only to look at, and no file's. */
export function TemplatePage({ template, onSettled }: { template: Template; onSettled: () => void }) {
  const [state] = useState((): State => {
    const page = emptyPage();
    apply(page, fromTemplate(template));
    return { ...page, comments: [], peers: [] };
  });
  const editor = useRef<Editor>(undefined);
  useEffect(onSettled, [onSettled]);
  const none = () => {};
  return <Sheet file={`template:${template.name}`} state={state} canEdit={false} owned={false} people={[]} away={[]} onMembers={none} cursors={[]} onWhere={none} who={(id) => ({ id, me: false })} self={{ id: "", me: true }} send={async () => ({ ok: false, missed: [] })} onNamed={async () => false} onComment={none} onResolve={none} onUncomment={none} onRecomment={none} onReact={none} say={none} onDuplicate={none} onDelete={none} onMake={none} onChange={async () => {}} onShare={none} editor={editor} />;
}

/**
 * The page from the copy kept on this device (kept-copy.ts), while its file can't be reached: only to read. A line of its
 * own above the page says what it is and from when for as long as it shows, and the page is under it, with nothing of it
 * covered: on a narrow window the line says "Offline copy", and its More shows the rest. `onAgain`: asks the file again.
 */
export function KeptPage({ file, copy, onAgain, onSettled }: { file: string; copy: Copy<State>; onAgain: () => void; onSettled: () => void }) {
  useMinute();
  const editor = useRef<Editor>(undefined);
  useEffect(onSettled, [onSettled]);
  const [whole, setWhole] = useState(false);
  const narrow = useNarrow();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const said = (text: string, problem = true) => setToasts([{ id: Date.now(), text, problem }]);
  const none = () => {};
  const again = { label: "Try again", run: onAgain };
  return (
    <div className="kept-view">
      {/* A narrow window has two words of it, and a button that shows the rest. */}
      <div className="kept-line">
        {narrow ? (
          <Notice title="Offline copy" action={[{ label: whole ? "Less" : "More", run: () => setWhole((w) => !w), expanded: whole }, again]}>
            {whole && `Kept on this device, from ${ago(copy.at)}. It can't be changed until Alto reaches the page.`}
          </Notice>
        ) : (
          <Notice title={`Offline: a copy kept on this device, from ${ago(copy.at)}. It can't be changed until Alto reaches the page.`} action={again} />
        )}
      </div>
      <div className="kept-under">
        <Sheet file={file} state={copy.value} canEdit={false} offline owned={false} people={[]} away={[]} onMembers={none} cursors={[]} onWhere={none} who={(id) => ({ id, me: false })} self={{ id: "", me: true }} send={async () => ({ ok: false, missed: [] })} onNamed={async () => false} onComment={none} onResolve={none} onUncomment={none} onRecomment={none} onReact={none} say={said} onDuplicate={none} onDelete={none} onMake={none} onChange={async () => {}} onShare={none} editor={editor} />
      </div>
      <Toasts canEdit={false} toasts={toasts} top={101} onClose={() => setToasts([])} />
    </div>
  );
}
