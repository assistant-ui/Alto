// A Pages file's page, for both sides: the file keeps it (host.ts) and the page lays its own edits over it until the
// file has them (src/main.tsx). A page is a title, an icon and a cover if it has them, whether it is pinned, and blocks
// in an order. Every change is an Edit, which names blocks
// by id: two people's edits to different blocks both stay, and so do their edits to different words of one block. Where
// both changed the same words, both versions stand, one below the other (alto-ui/lay-blocks).
//
// A block's words are inline Markdown, so a person's bold and an agent's are the same text (inline.ts reads and
// writes it for the page):
//
//   **bold**   *italic*   <u>underline</u>   ~~struck~~   ==highlighted==   `code`   [words](https://example.com)
//   <color red>words in a color</color>   <bg yellow>words on one</bg>   (COLORS, below, has the colors' names)
//   [a page's name](page:<its file's id>)   a link to another page
//   [@their name](person:<their id>)   somebody the page is shared with, tagged
//   [Dec 26, 2026](date:2026-12-26)   a day, which a press changes in a calendar
//
// A backslash before one of \ * ~ ` [ ] < = writes it plainly, and a line break inside a block is "\n". A code block's
// words are plain: nothing in them is a mark. So are a math block's, which are LaTeX: the page shows the equation they
// write. An example's are code too: how a component of the page's own files is used, which shows it live. A sandbox's are its files as JSON, a list of each one's path and its text, plain too:
// [["index.html","<h1>Hi</h1>"],["src/main.js","…"]]. Its index.html is a page the app shows, with the files it
// names beside it, and its scripts run once a person presses Run; HTML alone is that one page (sandboxFiles). A callout's are inline Markdown, as a paragraph's: it is a note set apart on a ground of its own. A table's are its rows as JSON, each a list of its cells'
// words, the first row its headings: [["Name","Due"],["Ana","4 March"]]. Its cells are plain too.
import { pathProblem, SANDBOX, type SandboxFile } from "../../shared/sandbox/files";
import { revsAfter, unreadBlocks } from "alto-ui/agent-blocks";
import { leftOf, markOf, type Moved, revsOfParts, unreadParts, type Unread } from "alto-ui/as-seen";
import { REACTIONS, TABLE } from "alto-ui/file-rules";
import { lay, layComment, layLine, type CommentEdit } from "alto-ui/lay";
import { isOneLine, oneLine } from "alto-ui/one-line";
import { eitherWay, layBlocks, overfills, placements, readPlacement, type Blocks, type Placement } from "alto-ui/lay-blocks";
import { hunksOf, lineHunks, type Hunk } from "alto-ui/line-hunks";
import { rebase, stretch, wordsOf } from "alto-ui/rebase";
import { idsFor, laidTables, saidIds, sameIds, tableBeside, tableOf, withIds as tableWithIds, withIdsIn, withIdsOn as tablesOn, type Table, type TableIds } from "alto-ui/tables";
import { BIT, colorOf, fromMarkdown, isTag, MARKS, plain, toMarkdown, type Run } from "./inline";

export const KINDS = ["text", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "callout", "code", "math", "sandbox", "app", "grid", "example", "media", "table", "divider"] as const;
export type Kind = (typeof KINDS)[number];

/** The colors by their names: what words are written in and stand on (inline.ts), and the ground a callout has. The page draws each in its own light and dark. */
export const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type Color = (typeof COLORS)[number];

/** The kinds whose text is code, kept as it is typed: no marks, no links. */
export const CODES: readonly Kind[] = ["code", "math"];
/** The kinds that are one thing on the page, with no caret in them: picked, moved and deleted whole. */
export const SOLIDS: readonly Kind[] = ["table", "sandbox", "app", "grid", "example", "media", "divider"];

/** A line break in inline Markdown or a table cell counts as one character. */
export const lineBreaks = (text: string) => text.replace(/\r\n?/g, "\n");
export const inlineText = (kind: Kind, text: string) => (CODES.includes(kind) || SOLIDS.includes(kind) ? text : lineBreaks(text));

/** A table's text for these rows: every row as wide as the widest, and at least one cell. A block's text, so MAX.text bounds it too. */
export function tableText(rows: readonly (readonly string[])[]): string {
  const wide = Math.max(1, ...rows.map((r) => r.length));
  return JSON.stringify((rows.length ? rows : [[]]).map((r) => Array.from({ length: wide }, (_, i) => lineBreaks(r[i] ?? ""))));
}
/** A table's rows from its text, as tableText writes them. Throws an Error that says what is wrong with it. */
export function tableRows(text: string): string[][] {
  const said = `A table's text is its rows as JSON, each a list of its cells' words, the first row its headings: [["Name","Due"],["Ana","4 March"]]. At most ${TABLE.rows} rows of ${TABLE.columns} cells.`;
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {
    throw new Error(said);
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > TABLE.rows) throw new Error(said);
  for (const row of rows) if (!Array.isArray(row) || row.length > TABLE.columns || row.some((cell) => typeof cell !== "string")) throw new Error(said);
  return JSON.parse(tableText(rows as string[][])) as string[][];
}

/** The kinds that are rows of a list: they can be set in, under the row above. */
export const LISTS: readonly Kind[] = ["bullet", "number", "todo"];

export type Block = Moved & {
  id: string;
  kind: Kind;
  /** Its words, as inline Markdown; a code block's are plain; a table's are its rows (tableText) a sandbox's its files (sandboxText), an app's the page of it that shows (appPage), and a grid's its rows of boxes (gridText), and a media block's what its file is (mediaText). A divider's is "". */
  text: string;
  /** An id for each of a table's rows and columns, which two people's changes are laid together by (alto-ui/tables). Every table in the file and on a page has them (withIds, readEdit); what an agent sends and reads doesn't. */
  ids?: TableIds;
  /** A grid's boxes in reading order. Like table ids, these stay out of what an agent reads. */
  boxIds?: string[];
  /** Each inferred match to changed content keeps its id and a mark of the guess. Older guesses have only the id. */
  guessedBoxIds?: string[];
  /** A ticked to-do. */
  checked?: true;
  /** How far in a list's row is set, from 1. Left out at the edge. */
  indent?: number;
  /** The number a list starts at where this row is its first (number). Left out where that is 1. A row after the first counts on, whatever it has. */
  start?: number;
  /**
   * A callout's look: the color of its ground (color), the color of its words and its mark (ink), and its icon, one
   * emoji or a glyph as a page's. Each is left out for the plain one: the sunken ground, the page's ink, a note's mark.
   */
  color?: Color;
  ink?: Color;
  icon?: string;
};

/**
 * How a page is set, for everyone on it. Each is left out for the plain one. `font`: the letters its words are in. `spacing`:
 * the room between its lines and blocks. `paper`: the color it stands on. `numbers`: its headings are numbered. `center`:
 * its icon, title and details are in the middle of the column.
 */
export type PageLook = { font?: (typeof FONTS)[number]; spacing?: (typeof SPACINGS)[number]; paper?: Color; numbers?: true; center?: true };
export const FONTS = ["serif", "mono"] as const;
export const SPACINGS = ["tight", "loose"] as const;

export type Page = {
  title: string;
  /** What stands beside the title: one emoji, or one of the page's own glyphs by name ("glyph:rocket"). "" for none. */
  icon: string;
  /** The wallpaper over the title, by its name (alto-ui/kit/bg), or "" for none. */
  cover: string;
  /** Whether the cover flows slowly, as a wallpaper does. */
  coverMotion: boolean;
  /** Pinned, for everyone on the page. */
  pinned: boolean;
  /** The page this one is a subpage of: that page's file, by its LiveWorker's id, or "" for none. */
  parent: string;
  /** Whether its details show under its title, for everyone on it: its tags, when it was made and by whom. */
  details: boolean;
  look: PageLook;
  /** Its tags, in the order they were given: a word or a few each. */
  tags: string[];
  /** On a page that is a skill, a way of doing something written down for agents: what it does and when to use it. Null on any other page. */
  skill: string | null;
  /** When it was first written on, in milliseconds, and who wrote then (their id in this app). 0 and "" while nobody has: the file says, not an edit. */
  created: number;
  author: string;
  blocks: Record<string, Block>;
  order: string[];
  /** The code its examples are made of, by path: components and styles. A page with any is a sandbox page, whose Code tab shows them; most have none. */
  files: Record<string, string>;
};

/** What of a page an edit sets whole. */
type Beside = Omit<Page, "title" | "created" | "author" | "blocks" | "order" | "files">;

/** A page with nothing on it yet, as a new file is. */
export const emptyPage = (): Page => ({ title: "", icon: "", cover: "", coverMotion: false, pinned: false, parent: "", details: false, look: {}, tags: [], skill: null, created: 0, author: "", blocks: {}, order: [], files: {} });

/** Both read tools share these fields. The live state also carries comments and peers. */
export function metadataOf(page: Page): Omit<Page, "blocks" | "order" | "files"> {
  const { title, icon, cover, coverMotion, pinned, parent, details, look, tags, skill, created, author } = page;
  return { title, icon, cover, coverMotion, pinned, parent, details, look, tags, skill, created, author };
}

/**
 * What agents call a skill: its page's title in lowercase letters and digits, with a hyphen between two words. Letters of
 * every script stay, which Claude Code and Codex take (claude.ai's upload takes a to z alone), or two titles in Japanese
 * would be one name. "skill" where the title has neither letter nor digit.
 */
export const skillName = (title: string): string =>
  [
    ...title
      .normalize("NFKD")
      // What an emoji carries unseen, and a Latin letter's accents.
      .replace(/[\p{Variation_Selector}\p{Me}]|(?<=\p{Script=Latin})\p{M}+/gu, "")
      .normalize("NFC")
      .toLowerCase()
      .replace(/ß/g, "ss")
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-/, ""),
  ]
    .slice(0, 64)
    .join("")
    .replace(/-$/, "") || "skill";

export type Edit = {
  title?: string;
  /** The title as it was where `title` was changed. What somebody else changed in it since stays (apply); without it, `title` wins whole. */
  titleFrom?: string;
  /** "" takes it away. */
  icon?: string;
  /** "" takes it away. */
  cover?: string;
  coverMotion?: boolean;
  pinned?: boolean;
  /** "" makes it a page of its own. */
  parent?: string;
  details?: boolean;
  /** What changes in how it is set: null for the plain one again. What isn't named stays. */
  look?: { [K in keyof PageLook]: PageLook[K] | null };
  /** All of its tags, as they are to be. */
  tags?: string[];
  /** What the skill does and when to use it, which makes the page a skill. Null makes it an ordinary page. */
  skill?: string | null;
  /**
   * What the edit sets from `icon` to `skill`, as it was where the change was made. What somebody else changed in it since
   * stays (BESIDE); without it, the change wins whole.
   */
  pageFrom?: Partial<Beside>;
  /** Blocks that are new or changed, whole. A new one goes last unless `place` names it. */
  put?: Block[];
  /** Where blocks go, one after another: after that block, or first (null). One whose `after` is gone stays where it is. */
  place?: Placement[];
  remove?: string[];
  /** A paragraph was split or joined: the words of `from` from its place on are in `to` now, from that place on. Places count the plain text. Comments on them go along. */
  words?: { from: { id: string; at: number }; to: { id: string; at: number } };
  /**
   * The blocks of `put` and `remove` as they were where the change was made. What somebody else changed in one since
   * stays (apply); without it, the change wins whole.
   */
  from?: Block[];
  /** Files of its code that are new or changed, each whole by its path; null takes one away. */
  files?: Record<string, string | null>;
  /**
   * The files of `files` as they were where the change was made, by path. What somebody else changed in one since stays
   * (apply), as with `from`; without it, the change wins whole.
   */
  filesFrom?: Record<string, string>;
};

// `chars` is all the blocks' text together. The file's host loads the whole page (SQLite's rows, then its blocks) and
// builds a browser's snapshot of it: about 6 bytes a character in CJK, so 2,000,000 is some 13 MB of a 128 MB isolate.
export const MAX = { title: 200, text: 20_000, blocks: 2000, chars: 2_000_000, indent: 4, tags: 12, tag: 32, skill: 1024 };

/** One emoji, as a person sees it: its parts joined, with its skin tone or flag. */
const EMOJI = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u200d\ufe0f]{0,15}$|^\p{Regional_Indicator}{2}$/u;
/** A glyph, by its name: what the page draws for it is the page's (src/glyphs.tsx); a name it doesn't know shows as no icon. */
const GLYPH = /^glyph:[a-z0-9-]{1,32}$/;
const COVER = /^[a-z0-9-]{1,32}$/;

const ID = /^[\w-]{1,64}$/;
const list = (value: unknown, what: string): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX.blocks) throw new Error(`${what} is a list of at most ${MAX.blocks}.`);
  return value;
};
const id = (value: unknown): string => {
  if (typeof value !== "string" || !ID.test(value)) throw new Error("A block's id is 1 to 64 letters, digits, - or _.");
  // Blocks are looked up by it, and every object has these.
  if (value in Object.prototype) throw new Error(`A block's id can't be ${value}. Make up another one.`);
  return value;
};

/**
 * A comment on the page: the first of a thread, about the page or about some words of it, or an answer in a thread.
 * Comments are beside the page. An edit can move the start of a quote without changing the comment itself.
 */
export interface Comment {
  id: string;
  /** Who wrote it (their id in this app, "" where nobody is signed in), whether an agent of theirs did, and when, in milliseconds. The file says all three, never the caller. */
  author: string;
  agent?: true;
  at: number;
  /** Its words, plain, with its line breaks. */
  text: string;
  /** The comment it answers: a thread's first. With none it starts a thread. */
  parent?: string;
  /**
   * Of a thread's first: the block it is about and the words it quotes from it, where it is about some, and how far
   * into the block's words they begin (from), which tells them from the same words elsewhere in the block.
   * The block may be gone since, or its words changed.
   */
  block?: string;
  quote?: string;
  from?: number;
  /** Of a thread's first: settled, and out of the way. */
  resolved?: true;
  /** When its words were last changed by its author, if they were. */
  edited?: number;
  /** Who answered it with which of REACTIONS: for each one given, the ids of who gave it, in the order they did. */
  reactions?: Record<string, string[]>;
}
/** What a page holds of comments at most, and a comment of words. */
export const COMMENTS = { count: 500, text: 4000, quote: 280 };
/** What a caller says to add a comment: the rest the file says. */
export type CommentInput = Pick<Comment, "id" | "text" | "parent" | "block" | "quote" | "from">;

/** A comment to add, from what a caller sent, among the comments there are. Throws in words for whoever sent it. */
export function readComment(input: unknown, comments: Comment[]): CommentInput {
  const c = (typeof input === "object" && input ? input : {}) as { [K in keyof CommentInput]?: unknown };
  const text = typeof c.text === "string" ? c.text.trim() : "";
  if (!text || text.length > COMMENTS.text) throw new Error(`A comment is 1 to ${COMMENTS.text.toLocaleString("en-US")} characters.`);
  if (typeof c.id !== "string" || !ID.test(c.id)) throw new Error("A comment's id is 1 to 64 letters, digits, - or _. Make one up for a new comment.");
  const made = { id: c.id, text };
  if (c.parent !== undefined && c.parent !== "") {
    const first = comments.find((x) => x.id === c.parent);
    if (!first || first.parent) throw new Error("An answer names the first comment of its thread (parent), which is one of the page's.");
    return { ...made, parent: first.id };
  }
  const quote = typeof c.quote === "string" ? c.quote.replace(/\s+/g, " ").trim().slice(0, COMMENTS.quote) : "";
  const from = Number.isInteger(c.from) && (c.from as number) > 0 && (c.from as number) <= MAX.text ? (c.from as number) : 0;
  return { ...made, ...(typeof c.block === "string" && ID.test(c.block) && { block: c.block }), ...(quote && { quote }), ...(quote && from && { from }) };
}

/**
 * Adds a comment, written by `by` at `at`. Nothing is added where one with its id is there already (the same comment
 * sent twice), or the page holds as many as it may: undefined then.
 */
export function addComment(comments: Comment[], input: CommentInput, by: { author: string; agent?: boolean; at: number }): Comment | undefined {
  if (comments.some((c) => c.id === input.id) || comments.length >= COMMENTS.count) return undefined;
  const made: Comment = { id: input.id, author: by.author, ...(by.agent && { agent: true as const }), at: by.at, text: input.text, ...(input.parent && { parent: input.parent }), ...(input.block && { block: input.block }), ...(input.quote && { quote: input.quote }), ...(input.from && { from: input.from }) };
  comments.push(made);
  return made;
}
/** A comment's words, changed. The comment as it is then, or undefined where there is none or the words are as they were. Throws where they are none a comment holds. */
export function editComment(comments: Comment[], edit: CommentEdit, at: number): Comment | undefined {
  const comment = comments.find((c) => c.id === edit.id);
  if (!comment) return undefined;
  const next = layComment(edit, comment.text, COMMENTS.text);
  if (next === comment.text) return undefined;
  comment.text = next;
  comment.edited = at;
  return comment;
}
/** Gives a comment one of REACTIONS from someone, or takes theirs back where they had given it. The comment as it is then, or undefined where there is none or nothing changed. Without `give` it toggles. */
export function reactComment(comments: Comment[], which: string, reaction: unknown, by: string, give?: boolean): Comment | undefined {
  const comment = comments.find((c) => c.id === which);
  if (!comment || typeof reaction !== "string" || !REACTIONS.includes(reaction)) return undefined;
  const given = comment.reactions?.[reaction] ?? [];
  if (given.includes(by) === give) return undefined;
  const now = given.includes(by) ? given.filter((who) => who !== by) : [...given, by];
  const all = { ...comment.reactions, [reaction]: now };
  if (!now.length) delete all[reaction];
  if (Object.keys(all).length) comment.reactions = all;
  else delete comment.reactions;
  return comment;
}
/** Settles a thread, or opens it again, by its first comment. The comment as it is then, or undefined where nothing changed. */
export function resolveComment(comments: Comment[], which: string, resolved: boolean): Comment | undefined {
  const first = comments.find((c) => c.id === which && !c.parent);
  if (!first || !!first.resolved === resolved) return undefined;
  if (resolved) first.resolved = true;
  else delete first.resolved;
  return first;
}
/** Whether somebody answered in the thread `which` began since the page saw the comments `saw` there (alto-ui/as-seen). */
export const answeredSince = (comments: Comment[], which: string, saw: unknown): boolean => leftOf(comments.filter((c) => c.parent === which), saw).length > 0;

/** A thread goes with all its replies. A change to the words of any one of them keeps it. */
export const editedSince = (comments: Comment[], which: string, revs?: Record<string, string>) =>
  !!revs && comments.some((c) => (c.id === which || c.parent === which) && revs[c.id] !== markOf(c.text));

/** Takes a comment away, and with a thread's first its answers. The ids that went. */
export function removeComment(comments: Comment[], which: string): string[] {
  const gone = comments.filter((c) => c.id === which || c.parent === which).map((c) => c.id);
  for (let i = comments.length - 1; i >= 0; i--) if (gone.includes(comments[i]!.id)) comments.splice(i, 1);
  return gone;
}

/** A color each for the people on a page, the ones Canvas gives its own: a person's caret and what they select are drawn in theirs. */
export const PEER_COLORS = ["#0090ff", "#8e4ec6", "#12a594", "#f76b15", "#e93d82", "#30a46c"];
/**
 * Where someone on the page is in it: their caret and what they have selected, as a place in a block's words at each
 * end (`at` and `to`, each a block's id and how many characters in, a line break one; the same place twice is a caret),
 * or the blocks they picked whole. None of it is kept: it is said by a page while it is open.
 */
export type Where = { at: [string, number]; to: [string, number] } | { picks: string[] };
/** Where someone says they are, as far as it is a place a page can be in: undefined for anything else. */
export function readWhere(said: unknown): Where | undefined {
  const w = (typeof said === "object" && said ? said : {}) as { at?: unknown; to?: unknown; picks?: unknown };
  const place = (p: unknown): p is [string, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && ID.test(p[0]) && Number.isInteger(p[1]) && p[1] >= 0 && p[1] <= MAX.text;
  if (place(w.at) && place(w.to)) return { at: [w.at[0], w.at[1]], to: [w.to[0], w.to[1]] };
  if (Array.isArray(w.picks) && w.picks.length > 0 && w.picks.length <= 64 && w.picks.every((id) => typeof id === "string" && ID.test(id))) return { picks: [...(w.picks as string[])] };
  return undefined;
}

/**
 * The page of another app that an app block shows, from its text: that app's DID, then the page's path in it
 * (did:web:alto-os.com:apps:kit/components). Undefined where the text isn't one.
 */
export function appPage(text: string): { app: string; path: string } | undefined {
  const [, app, path] = /^(did:[a-z0-9]+:[\w.:%-]+)(\/(?![/\\])\S*)$/.exec(text.trim()) ?? [];
  return app && path ? { app, path } : undefined;
}

/**
 * A sandbox's files from its text, in the order of their paths. The text is the files as JSON, a list of [path, text]
 * pairs. Any other text is one page, index.html: what a sandbox was before it had files, and what an agent may still
 * send. Throws, in words for whoever wrote it, when the list isn't one a sandbox holds.
 */
export function sandboxFiles(text: string): SandboxFile[] {
  let list: unknown;
  try {
    list = text.trimStart().startsWith("[") ? JSON.parse(text) : undefined;
  } catch {
    // Not a list: a page that happens to start with a bracket.
  }
  if (!Array.isArray(list)) return [{ path: "index.html", text }];
  if (!list.length) return [{ path: "index.html", text: "" }];
  if (list.length > SANDBOX.files || !list.every((f): f is [string, string] => Array.isArray(f) && f.length === 2 && typeof f[0] === "string" && typeof f[1] === "string"))
    throw new Error(`A sandbox's files are a list of [path, text] pairs, at most ${SANDBOX.files} of them: [["index.html","<h1>Hi</h1>"],["main.js","…"]].`);
  const files = list.map(([path, held]) => ({ path, text: held })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  for (const [i, f] of files.entries()) {
    const problem = pathProblem(f.path);
    if (problem) throw new Error(problem);
    if (files[i + 1]?.path === f.path) throw new Error(`A sandbox has one file at each path: ${f.path} is there twice.`);
  }
  return files;
}
/** What the files of a sandbox page hold at most: how many, and all their text together. Each is as long as a block at most. */
export const PROJECT = { files: 100, chars: 500_000 };

/**
 * What the file at `path` holds after the edit, with what somebody else changed in it since (filesFrom); undefined when it
 * goes. One that was changed since isn't taken away.
 */
function fileAfter(page: Pick<Page, "files">, edit: Edit, path: string): string | undefined {
  const [mine, from, now] = [edit.files![path]!, edit.filesFrom?.[path], page.files[path]];
  if (from === undefined || now === undefined || now === from) return mine ?? undefined;
  return mine === null ? now : lay(from, mine, now).text;
}

/** The title after an edit that has one, with what somebody else changed in it since (titleFrom). */
const titleAfter = (page: Pick<Page, "title">, { title, titleFrom }: Edit): string => (titleFrom === undefined ? title! : layLine(titleFrom, title!, page.title).text);

/** `mine`, where nobody changed it since `from`. */
const unlessChanged = <T>(mine: T, now: T, from: T): T => (now === from ? mine : now);

/** The page's tags, where `from` was made `mine`: of what somebody else did with them since, only the tags added or taken away here change. */
export function tagsAfter(mine: string[], now: string[], from: string[]): string[] {
  if (now.join("\n") === from.join("\n")) return mine;
  const tags = now.filter((t) => mine.includes(t) || !from.includes(t));
  return [...tags, ...mine.filter((t) => !from.includes(t) && !tags.includes(t))];
}

/**
 * What becomes of each thing an edit sets whole, by what it was where the change was made (`from`, which is `now` where the
 * edit doesn't say). A page sends what it couldn't up to a day later (useKeepUnsent), over what others did meanwhile: so
 * a new field of Page doesn't compile before it is said here.
 */
const BESIDE: { [K in keyof Beside]: (mine: Exclude<Edit[K], undefined>, now: Page[K], from: Page[K]) => Page[K] } = {
  icon: unlessChanged,
  cover: unlessChanged,
  coverMotion: unlessChanged,
  pinned: unlessChanged,
  parent: unlessChanged,
  details: unlessChanged,
  // A file still served by a build from before pages had looks says none.
  look: (mine, now, from) => Object.fromEntries(Object.entries({ ...now, ...Object.fromEntries(Object.entries(mine).filter(([key]) => now?.[key as keyof PageLook] === from?.[key as keyof PageLook])) }).filter(([, to]) => to !== null)),
  tags: tagsAfter,
  // What is written in it stays, also where somebody else made it an ordinary page.
  skill: (mine, now, from) => (now === from || now === null ? mine : mine === null ? now : layLine(from ?? "", mine, now).text),
};
const besideIn = (edit: Edit) => (Object.keys(BESIDE) as (keyof Beside)[]).filter((key) => edit[key] !== undefined);
function besideAfter<K extends keyof Beside>(page: Page, { pageFrom = {}, ...edit }: Edit, key: K): Page[K] {
  return BESIDE[key](edit[key] as Exclude<Edit[K], undefined>, page[key], Object.hasOwn(pageFrom, key) ? (pageFrom as Page)[key] : page[key]);
}
function setBeside<K extends keyof Beside>(page: Page, edit: Edit, key: K) {
  const after = besideAfter(page, edit, key);
  if (JSON.stringify(after) !== JSON.stringify(page[key])) page[key] = after;
}

/** A person's edit, which says what the title and all it sets whole were on `page`, where it doesn't yet. */
export function fromPage(edit: Edit, page: Page): Edit {
  const beside = besideIn(edit);
  return {
    ...(edit.title !== undefined && { titleFrom: page.title }),
    ...edit,
    ...(beside.length && { pageFrom: { ...Object.fromEntries(beside.map((key) => [key, page[key]])), ...edit.pageFrom } }),
  };
}

/** What an edit of `files` was made over (Edit.filesFrom), of the page's files as they were. */
export const filesFrom = (files: Record<string, unknown>, was: Record<string, string>): Record<string, string> =>
  Object.fromEntries(Object.keys(files).flatMap((path) => (was[path] === undefined ? [] : [[path, was[path]]])));

/** A sandbox's text from its files: how the page keeps it, so two that hold the same are the same text. */
export const sandboxText = (files: SandboxFile[]): string => JSON.stringify([...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => [f.path, f.text]));

/** What a file on a page has at most, in bytes, and what is sent of it at once. */
export const MEDIA = { bytes: 100 * 1024 * 1024, part: 1024 * 1024 };
/**
 * The file a media block shows: a picture, a video, a sound, or any other. Its bytes are the page's (backend/src/media.ts),
 * by its id. `w`, `h`: how large a picture or a video is, in pixels; without them a PNG, JPEG, GIF or WebP
 * is measured as it is drawn, and any other is shown as a file.
 */
export type Media = { id: string; name: string; type: string; size: number; w?: number; h?: number };
/** A media block's text from its file: how the page keeps it. */
export const mediaText = ({ id, name, type, size, w, h }: Media): string => JSON.stringify({ id, name, type, size, ...(w && h && { w, h }) });
/** The file from a media block's text. Throws, in words for whoever wrote it, when it isn't one. */
export function mediaOf(text: string): Media {
  let m: { [K in keyof Media]?: unknown } | undefined;
  try {
    m = JSON.parse(text);
  } catch {
    // Said below.
  }
  const { id, name, type, size, w, h } = m ?? {};
  if (typeof id !== "string" || !/^[A-Za-z0-9-]{8,40}$/.test(id) || typeof name !== "string" || !name || name.length > 200 || typeof type !== "string" || !/^[\w.+-]+\/[\w.+-]+$/.test(type) || !Number.isSafeInteger(size) || (size as number) < 1 || (size as number) > MEDIA.bytes)
    throw new Error("A media block's text is as read gave it: only a person's upload makes one. It can be moved, copied and removed.");
  const side = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0 && (n as number) < 100_000;
  // A name that came with a line break is put on one line, not refused: its picture would be gone from the page.
  return { id, name: oneLine(name), type, size: size as number, ...(side(w) && side(h) && { w, h }) };
}

/** The most cells a grid holds, and how many of them side by side; and the letters of a cell's name. */
export const GRID = { cells: 48, across: 3, name: 80 };
/** One of a grid's boxes: its name, and its HTML, which is drawn with the kit's styles. */
export type Cell = { name: string; html: string };
const isCell = (c: unknown): c is [string, string] => Array.isArray(c) && c.length === 2 && typeof c[0] === "string" && typeof c[1] === "string";
const gridName = (name: string) => oneLine(name).replace(/`/g, " ");
/** A grid's rows of cells from its text: a list of rows, each a list of [name, html] pairs, as JSON. Throws, in words for whoever wrote it, when it isn't one. */
export function gridRows(text: string): Cell[][] {
  let list: unknown;
  try {
    list = JSON.parse(text);
  } catch {
    // Said below.
  }
  if (!Array.isArray(list) || list.flat().length > GRID.cells || !list.every((row): row is [string, string][] => Array.isArray(row) && row.length <= GRID.across && row.every(isCell)))
    throw new Error(`A grid's text is its rows as JSON, each a list of up to ${GRID.across} [name, html] pairs, at most ${GRID.cells} in all: [[["Button","<button class=solid-btn>Create</button>"],["Field","<label class=field><input></label>"]]].`);
  const long = list.flat().find(([name]) => name.length > GRID.name);
  if (long) throw new Error(`A grid box's name is at most ${GRID.name} characters, and this one has ${long[0].length}: ${[...long[0]].slice(0, 30).join("")}…`);
  return list.map((row) => row.map(([name, html]) => ({ name: gridName(name), html })));
}
/** A grid's text from its rows: how the page keeps it, with no empty row. A name is one line, with no backtick, as a fence says it in Markdown (src/clip.ts). */
export const gridText = (rows: readonly (readonly Cell[])[]): string => JSON.stringify(rows.filter((row) => row.length).map((row) => row.map((c) => [gridName(c.name).slice(0, GRID.name), c.html])));

/** A list's first number as its block keeps it: 0 to 999,999,999. None for 1, and for what is no such number. */
export const startOf = (n: unknown): number | undefined => (Number.isInteger(n) && (n as number) >= 0 && (n as number) < 1e9 && n !== 1 ? (n as number) : undefined);
/** The number each numbered row shows (`n`), and the one its list starts at (`from`). Rows count on until a block that is no list's row, a row less far in, or one of another kind at their depth. */
export function numbered(blocks: readonly Omit<Block, "id">[]): ({ n: number; from: number } | undefined)[] {
  /** The last number at each depth, in the lists that are open. */
  const open: ({ n: number; from: number } | undefined)[] = [];
  return blocks.map((b) => {
    const depth = b.indent ?? 0;
    open.length = LISTS.includes(b.kind) ? Math.min(open.length, b.kind === "number" ? depth + 1 : depth) : 0;
    if (b.kind !== "number") return undefined;
    const last = open[depth];
    const from = last?.from ?? b.start ?? 1;
    return (open[depth] = { n: last ? last.n + 1 : from, from });
  });
}

/** A block as the page keeps it, from what a caller sent: only what its kind holds, so two that look alike are alike. */
export function block(input: unknown): Block {
  const b = (typeof input === "object" && input ? input : {}) as { [K in keyof Block]?: unknown };
  const kind = KINDS.find((k) => k === b.kind);
  if (!kind) throw new Error(`A block's kind is one of ${KINDS.join(", ")}.`);
  if (kind === "divider") return { id: id(b.id), kind, text: "" };
  const given = b.text ?? "";
  if (typeof given !== "string" || given.length > MAX.text) throw new Error(`A block holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
  if (kind === "app" && !appPage(given)) throw new Error("An app block's text is an app's DID and the path of a page in it: did:web:alto-os.com:apps:kit/components.");
  // A table is kept as tableText writes it, so two that hold the same are the same text. One with no text is one cell.
  // A sandbox is kept as sandboxText writes it, the same way: HTML alone becomes its one page.
  const rows = kind === "table" ? (given ? tableRows(given) : [[""]]) : undefined;
  const ids = rows && idsFor(rows, b.ids);
  const grid = kind === "grid" ? (given ? gridRows(given) : []) : undefined;
  const boxIds = grid && validBoxes(grid.flat().length, b.boxIds);
  const text = rows ? tableText(rows) : kind === "sandbox" ? sandboxText(sandboxFiles(given)) : grid ? gridText(grid) : kind === "media" ? mediaText(mediaOf(given)) : inlineText(kind, given);
  // What is kept can be longer than what was sent: JSON's quotes and escapes.
  if (text.length > MAX.text) throw new Error(`A block holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
  const indent = LISTS.includes(kind) && Number.isInteger(b.indent) ? Math.min(Math.max(b.indent as number, 0), MAX.indent) : 0;
  const start = kind === "number" ? startOf(b.start) : undefined;
  if (kind === "number" && typeof b.start === "number" && b.start !== 1 && start === undefined) throw new Error("A list starts at a whole number from 0 to 999,999,999.");
  const color = kind === "callout" ? COLORS.find((c) => c === b.color) : undefined;
  const ink = kind === "callout" ? COLORS.find((c) => c === b.ink) : undefined;
  const icon = kind === "callout" && typeof b.icon === "string" && (EMOJI.test(b.icon) || GLYPH.test(b.icon)) ? b.icon : undefined;
  return { id: id(b.id), kind, text, ...(ids && { ids }), ...(boxIds && { boxIds, ...boxGuesses(boxIds, b) }), ...(kind === "todo" && b.checked === true && { checked: true as const }), ...(indent > 0 && { indent }), ...(start !== undefined && { start }), ...(color && { color }), ...(ink && { ink }), ...(icon && { icon }) };
}

/** A block kept by an older page, also when sent back as the base of an edit. */
export function keptBlock(b: Block): Block {
  if (b.kind === "table" && b.text.includes("\\r")) {
    try {
      return { ...b, text: tableText(tableRows(b.text)) };
    } catch {
      // A table from before today's limits can still be read and replaced.
      return b;
    }
  }
  const text = inlineText(b.kind, b.text);
  return text === b.text ? b : { ...b, text };
}

/** A table block's rows, where they can be read. */
function rowsIn(b: Omit<Block, "id">): string[][] | undefined {
  try {
    return b.kind === "table" ? (b.text ? tableRows(b.text) : [[""]]) : undefined;
  } catch {
    return undefined;
  }
}
const tableIn = (b: Block, from?: Table): Table | undefined => {
  const rows = rowsIn(b);
  return rows && tableOf(rows, b.ids, from);
};

export const newBoxId = () => crypto.randomUUID().slice(0, 18);
function validBoxes(count: number, ids: unknown): string[] | undefined {
  if (!Array.isArray(ids) || ids.length !== count || new Set(ids).size !== count) return undefined;
  const all = [...ids];
  return all.every((id) => typeof id === "string" && /^[\w-]{1,24}$/.test(id)) ? all : undefined;
}

/** A grid kept before today's limits can still be opened and replaced. */
function boxesIn(b: Block): Cell[] {
  try {
    return gridRows(b.text).flat();
  } catch {
    return [];
  }
}

/** How much HTML survives a single edit. A name can identify even a complete rewrite. */
function boxMatch(before: Cell, after: Cell) {
  const named = !!after.name && after.name === before.name;
  const renamed = !named && !!before.name && !!after.name;
  const change = stretch(before.html, after.html);
  const shared = change.from + before.html.length - change.to;
  if (named || before.html === after.html) return { named, shared };
  // Replacing all the text between two tags can leave the same markup on several unrelated boxes.
  if (before.html[change.from - 1] === ">" && before.html[change.to] === "<") return;
  // Keep insertions and deletions. For replacements, require at least as much unchanged HTML as changed, and the same of the
  // words: small boxes are mostly the same tags. Under another name only the words tell, and three quarters of them stay.
  const insertedOrDeleted = change.from === change.to || change.from === change.toB;
  const [words, now] = [before, after].map(({ html }) => html.replace(/<[^>]*>/g, "")) as [string, string];
  if (!renamed && insertedOrDeleted ? shared > 0 : kept(before.html, after.html) >= 0.5 && (words || now ? kept(words, now) >= (renamed ? 0.75 : 0.5) : !renamed)) return { named, shared };
}
/** The part of the longer of two texts that is in both around a single edit. */
function kept(a: string, b: string): number {
  const { from, to } = stretch(a, b);
  return (from + a.length - to) / Math.max(a.length, b.length);
}

/** Only where a grid came without ids do its words tell which box is which. Keep exact matches even across
 * arbitrary moves, then match by name and HTML. Use position only between the same kept neighbours. */
function boxesWithIds(b: Block, was?: Block, beside?: Block): Block {
  if (b.kind !== "grid") return b;
  const cells = boxesIn(b);
  // A page can send the same boxes without the file's guesses. A stale edit has its own history.
  if (beside && same(was, beside)) was = beside;
  const identified = (boxIds: string[], guesses?: Map<string, string>) => {
    const guessedBoxIds = boxIds.flatMap((id) => guesses?.get(id) ?? (was && guessOf(was, id)) ?? []);
    return { ...b, boxIds, ...(guessedBoxIds.length && { guessedBoxIds }) };
  };
  const sent = validBoxes(cells.length, b.boxIds);
  // An editor sends the marks for this version, including an empty list when Undo restores an unmarked box.
  if (sent) return beside && was?.guessedBoxIds && !b.guessedBoxIds ? identified(sent) : b;
  const lines = (cells: Cell[]): [string, string][] => cells.map(({ name, html }) => [name, html]);
  const after = lines(cells);
  if (was?.kind !== "grid") return { ...b, boxIds: saidIds(after).rows };
  const old = boxesIn(was);
  const before = lines(old);
  const ids = validBoxes(before.length, was.boxIds) ?? saidIds(before).rows;
  const says = (rows: string[][]) => rows.map((line) => JSON.stringify(line));
  const [a, z] = [says(before), says(after)];
  const { from, to, toB } = stretch(a, z);
  const left = a.slice(from, to).map((_, i) => i + from);
  const paired = z.slice(from, toB).map((line) => {
    const at = left.findIndex((i) => a[i] === line);
    return at < 0 ? undefined : left.splice(at, 1)[0];
  });
  // Reserve the strongest matches first, even when a new box precedes an edited one.
  const matches = [];
  for (const [j, match] of paired.entries()) {
    if (match !== undefined) continue;
    for (const i of left) {
      const found = boxMatch(old[i]!, cells[from + j]!);
      if (found) matches.push({ i, j, ...found });
    }
  }
  matches.sort((a, b) => Number(b.named) - Number(a.named) || b.shared - a.shared);
  // Two that are as much alike don't tell: neither is matched, as one may have been deleted and the other rewritten.
  const unsure = new Set<string>();
  for (const one of matches) {
    const { i, j, named, shared } = one;
    const at = left.indexOf(i);
    if (paired[j] !== undefined || at < 0 || unsure.has(`was ${i}`) || unsure.has(`is ${j}`)) continue;
    const rival = matches.some((o) => o !== one && o.named === named && o.shared === shared && (o.j === j ? left.includes(o.i) : o.i === i && paired[o.j] === undefined));
    if (rival) unsure.add(`was ${i}`).add(`is ${j}`);
    else paired[j] = left.splice(at, 1)[0];
  }
  // A gap keeps its places only if the same number of unmatched boxes stood there before.
  const places = [...paired];
  let start = 0;
  for (let end = 0; end <= paired.length; end++) {
    if (end < paired.length && paired[end] === undefined) continue;
    const first = start ? paired[start - 1]! + 1 : from;
    const limit = paired[end] ?? to;
    const gap = left.filter((i) => i >= first && i < limit);
    if (gap.length === end - start && gap.length === limit - first) places.splice(start, gap.length, ...gap);
    start = end + 1;
  }
  // Keep the running box's id, but distinguish successive guesses even if the HTML repeats.
  const guesses = new Map<string, string>();
  for (const [j, i] of places.entries()) {
    if (i === undefined || a[i] === z[from + j]) continue;
    const id = ids[i]!;
    guesses.set(id, id + ":" + markOf([guessOf(was, id), a[i], z[from + j]]));
  }
  const added = after.slice(from, toB).filter((_, j) => places[j] === undefined);
  const fresh = saidIds(added, new Set([...ids, ...(beside?.boxIds ?? [])])).rows;
  const middle = places.map((i) => (i === undefined ? fresh.shift()! : ids[i]!));
  return identified([...ids.slice(0, from), ...middle, ...ids.slice(to)], guesses);
}

/** Keep one valid mark per surviving box, in reading order. */
export function boxGuesses(boxIds: string[], b: { guessedBoxIds?: unknown }) {
  const guessedBoxIds = boxIds.flatMap((id) => guessOf(b, id) ?? []);
  return guessedBoxIds.length || (Array.isArray(b.guessedBoxIds) && !b.guessedBoxIds.length) ? { guessedBoxIds } : {};
}

function guessOf(b: { guessedBoxIds?: unknown }, id: string): string | undefined {
  if (!Array.isArray(b.guessedBoxIds)) return;
  return b.guessedBoxIds.find((g) => g === id ||
    (typeof g === "string" && g.startsWith(id + ":") && /^[a-z0-9]{1,11}$/.test(g.slice(id.length + 1))));
}

/** A file supplies missing ids in memory. The next edit of that block keeps them. */
export const withIds = (b: Block): Block => boxesWithIds(tableWithIds(b, rowsIn));
/** A page's blocks from its file, including hosts that still send text alone. */
export const withIdsOn = <P extends Page>(page: P, last: Map<string, Block>): P => {
  let blocks = tablesOn(page.blocks, last, rowsIn);
  for (const [id, b] of Object.entries(blocks)) {
    if (b.kind !== "grid") continue;
    const now = boxesWithIds(b, last.get(id));
    last.set(id, now);
    if (now !== b) {
      if (blocks === page.blocks) blocks = { ...blocks };
      blocks[id] = now;
    }
  }
  return blocks === page.blocks ? page : { ...page, blocks };
};
/** A block as an agent reads it. */
export const withoutIds = ({ moved: _move, earlier: _earlier, ids: _, boxIds: _boxes, guessedBoxIds: _guessed, ...b }: Block): Block => b;

/** A callout's look, of a block or on its own. */
export type Look = Pick<Block, "color" | "ink" | "icon">;
export const lookOf = (b: Look): Look => ({ color: b.color, ink: b.ink, icon: b.icon });
export const sameLook = (a: Look, b: Look): boolean => a.color === b.color && a.ink === b.ink && a.icon === b.icon;

/** What an agent names a block by: another once anything in it is (alto-ui/agent-blocks). */
export const revOf = (b: Block): string => {
  try {
    return markOf(withoutIds(block(b)));
  } catch {
    // Kept from before a rule it breaks: as it is. It can be read, and replaced.
    return markOf(withoutIds(b));
  }
};
/** The same of each of the page's files, by its path. */
export const fileRevs = revsOfParts;

/**
 * What an agent's `edit` of the page would write over or take away without having read it as it is: blocks, and files, whose
 * revs it sends as `fileRevs`. `edit` is what was made of what it `sent` (readEdit).
 */
export function unreadIn(page: Pick<Page, "blocks" | "files">, edit: Edit, sent: unknown): Unread[] {
  const files = unreadParts(page.files, edit.files ?? {}, (sent as { fileRevs?: unknown } | null)?.fileRevs, (path) => `File ${path}`);
  return [...unreadBlocks(page.blocks, edit, sent as { put?: unknown; revs?: unknown }, { revOf, says: BLOCKS.says, shown: withoutIds }), ...files];
}
/** The revs of what an edit put there, for its answer. */
export function revsOf(page: Pick<Page, "blocks" | "files">, edit: Edit): { revs?: Record<string, string>; fileRevs?: Record<string, string> } {
  const revs = revsAfter(page.blocks, edit, revOf);
  const files = fileRevs(Object.fromEntries(Object.entries(edit.files ?? {}).flatMap(([path, sent]) => (sent !== null && page.files[path] === sent ? [[path, sent]] : []))));
  return { ...(Object.keys(revs).length && { revs }), ...(Object.keys(files).length && { fileRevs: files }) };
}

/** Whether two blocks hold the same. */
export const same = (a: Block | undefined, b: Block | undefined): boolean => a === b || (!!a && !!b && a.id === b.id && a.kind === b.kind && a.text === b.text && a.checked === b.checked && a.indent === b.indent && a.start === b.start && sameIds(a.ids, b.ids) && (a.boxIds === b.boxIds || a.boxIds?.join() === b.boxIds?.join()) && sameLook(a, b));

/** What changes in how a page is set, read from what a caller sent. false is as good as null: the plain one. */
function readLook(input: unknown): NonNullable<Edit["look"]> {
  const e = (typeof input === "object" && input ? input : {}) as { [K in keyof PageLook]?: unknown };
  const look: NonNullable<Edit["look"]> = {};
  const one = <T extends string>(key: string, value: unknown, all: readonly T[]): T | null => {
    if (value === null) return null;
    if (!all.includes(value as T)) throw new Error(`look.${key} is one of ${all.join(", ")}, or null for the plain one.`);
    return value as T;
  };
  if (e.font !== undefined) look.font = one("font", e.font, FONTS);
  if (e.spacing !== undefined) look.spacing = one("spacing", e.spacing, SPACINGS);
  if (e.paper !== undefined) look.paper = one("paper", e.paper, COLORS);
  for (const key of ["numbers", "center"] as const) {
    if (e[key] === undefined) continue;
    if (e[key] !== null && typeof e[key] !== "boolean") throw new Error(`look.${key} is true or false.`);
    look[key] = e[key] ? true : null;
  }
  return look;
}

/**
 * An Edit read from what a caller sent, for the page it is about to change: only what a page holds, within MAX, and
 * nothing empty. Throws an Error that says what is wrong with it.
 */
export function readEdit(input: unknown, page: Page): Edit {
  const e = (typeof input === "object" && input ? input : {}) as { [K in keyof Edit]?: unknown };
  const edit: Edit = {};
  if (e.title !== undefined) {
    if (typeof e.title !== "string" || e.title.length > MAX.title || !isOneLine(e.title)) throw new Error(`A title is one line of at most ${MAX.title} characters.`);
    edit.title = e.title;
    if (typeof e.titleFrom === "string") edit.titleFrom = e.titleFrom;
    if (titleAfter(page, edit).length > MAX.title) throw new Error(`Someone else is writing the title too. Together it is over ${MAX.title} characters.`);
  }
  if (e.icon !== undefined) {
    if (typeof e.icon !== "string" || (e.icon && !EMOJI.test(e.icon) && !GLYPH.test(e.icon))) throw new Error('An icon is one emoji, or a glyph by its name, as "glyph:rocket".');
    edit.icon = e.icon;
  }
  if (e.cover !== undefined) {
    if (typeof e.cover !== "string" || (e.cover && !COVER.test(e.cover))) throw new Error("A cover is a wallpaper's name: up to 32 lowercase letters, digits or -.");
    edit.cover = e.cover;
  }
  if (e.parent !== undefined) {
    if (typeof e.parent !== "string" || !/^[\w.:-]{0,128}$/.test(e.parent)) throw new Error("A parent is another page's file, by its id.");
    edit.parent = e.parent;
  }
  if (e.tags !== undefined) {
    const said = `Tags are at most ${MAX.tags}, each one line of 1 to ${MAX.tag} characters.`;
    if (!Array.isArray(e.tags) || e.tags.length > MAX.tags) throw new Error(said);
    const tags = e.tags.map((tag: unknown) => (typeof tag === "string" ? tag.trim() : ""));
    if (tags.some((tag) => !tag || tag.length > MAX.tag || !isOneLine(tag))) throw new Error(said);
    // One of each: a tag given twice is the first of the two.
    edit.tags = tags.filter((tag, i) => tags.indexOf(tag) === i);
  }
  if (e.skill !== undefined) {
    if (e.skill !== null && (typeof e.skill !== "string" || e.skill.length > MAX.skill || !isOneLine(e.skill))) throw new Error(`skill is one line of at most ${MAX.skill} characters, or null where the page is no skill.`);
    edit.skill = e.skill;
  }
  if (e.files !== undefined) {
    if (typeof e.files !== "object" || !e.files || Array.isArray(e.files)) throw new Error('files is each file\'s text by its path, or null to take it away: { "button.tsx": "…", "old.css": null }.');
    const files: Record<string, string | null> = {};
    for (const [path, text] of Object.entries(e.files as Record<string, unknown>)) {
      const problem = pathProblem(path);
      if (problem) throw new Error(problem);
      if (path in Object.prototype) throw new Error(`A file can't be called ${path}. Give it another name.`);
      if (text !== null && (typeof text !== "string" || text.length > MAX.text)) throw new Error(`A file holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
      files[path] = text;
    }
    edit.files = files;
    // Only compared with, never kept.
    const was = (typeof e.filesFrom === "object" && e.filesFrom ? e.filesFrom : {}) as Record<string, unknown>;
    const from = Object.fromEntries(Object.keys(files).flatMap((path) => (Object.hasOwn(was, path) && typeof was[path] === "string" ? [[path, was[path] as string]] : [])));
    if (Object.keys(from).length) edit.filesFrom = from;
    // What they hold after it, both versions where two changed the same lines. An edit that makes them no longer goes through.
    const after = { ...page.files };
    for (const path of Object.keys(files)) {
      const text = fileAfter(page, edit, path);
      if (text === undefined) delete after[path];
      else after[path] = text;
      if ((text?.length ?? 0) > Math.max(MAX.text, page.files[path]?.length ?? 0)) throw new Error(`A file holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
    }
    const size = (of: Record<string, string>) => Object.values(of).reduce((sum, text) => sum + text.length, 0);
    if (Object.keys(after).length > Math.max(PROJECT.files, Object.keys(page.files).length)) throw new Error(`A page holds at most ${PROJECT.files} files.`);
    if (size(after) > Math.max(PROJECT.chars, size(page.files))) throw new Error(`A page's files hold at most ${PROJECT.chars.toLocaleString("en-US")} characters.`);
  }
  for (const flag of ["coverMotion", "pinned", "details"] as const) {
    if (e[flag] === undefined) continue;
    if (typeof e[flag] !== "boolean") throw new Error(`${flag} is true or false.`);
    edit[flag] = e[flag];
  }
  if (e.look !== undefined) edit.look = readLook(e.look);
  // Only compared with, never kept.
  const before = (typeof e.pageFrom === "object" && e.pageFrom ? e.pageFrom : {}) as Record<string, unknown>;
  const sort = (value: unknown) => (Array.isArray(value) ? value.every((one) => typeof one === "string") && "tags" : value === null ? "string" : typeof value);
  const pageFrom = Object.fromEntries(besideIn(edit).flatMap((key) => (Object.hasOwn(before, key) && sort(before[key]) === sort(emptyPage()[key]) ? [[key, before[key]]] : [])));
  if (Object.keys(pageFrom).length) edit.pageFrom = pageFrom;
  if (edit.tags && besideAfter(page, edit, "tags").length > MAX.tags) throw new Error(`Someone else has given it tags too. Together they are over ${MAX.tags}.`);
  if (edit.skill && besideAfter(page, edit, "skill")!.length > MAX.skill) throw new Error(`Someone else is writing what the skill does too. Together it is over ${MAX.skill} characters.`);
  const full = `A page holds at most ${MAX.blocks.toLocaleString("en-US")} blocks.`;
  if (Array.isArray(e.put) && e.put.length > MAX.blocks) throw new Error(full);
  // A page still open from before there were media blocks shows one as words, and sends it back so: the block stays the file it is.
  const put = list(e.put, "put")
    .map(block)
    .filter((b) => !(b.kind !== "media" && page.blocks[b.id]?.kind === "media" && b.text.includes(mediaOf(page.blocks[b.id]!.text).id)));
  const place = list(e.place, "place").map((p) => readPlacement(p, id, page.blocks));
  const remove = list(e.remove, "remove").map(id);
  if (place.length) edit.place = place;
  if (remove.length) edit.remove = remove;
  if (e.words !== undefined) {
    const point = (p: unknown) => {
      const { id: which, at } = (p ?? {}) as { id?: unknown; at?: unknown };
      if (typeof at !== "number" || !Number.isInteger(at) || at < 0 || at > MAX.text) throw new Error(`A place in a block is a whole number from 0 to ${MAX.text}.`);
      return { id: id(which), at };
    };
    const words = e.words as { from?: unknown; to?: unknown } | null;
    edit.words = { from: point(words?.from), to: point(words?.to) };
  }
  // Only compared with, never kept: one that is no block is as good as none.
  const named = new Set([...put.map((b) => b.id), ...remove]);
  const from = (Array.isArray(e.from) ? (e.from as (Block | null)[]) : []).filter((b): b is Block => !!b && named.has(b.id) && KINDS.includes(b.kind) && typeof b.text === "string" && b.text.length <= MAX.text);
  const given = withIdsIn(put, from.map(keptBlock), page.blocks, rowsIn);
  // A base that is the block as it stands knows its guesses too: older pages may send the ids alone.
  const was = new Map(given.from.map((b) => [b.id, boxesWithIds(b, page.blocks[b.id], same(b, page.blocks[b.id]) ? page.blocks[b.id] : undefined)]));
  if (put.length) edit.put = given.put.map((b) => boxesWithIds(b, was.get(b.id) ?? page.blocks[b.id], page.blocks[b.id]));
  if (from.length) edit.from = [...was.values()];
  const over = overfills(page, edit, BLOCKS, (b) => b.text.length, MAX.chars);
  if (over) throw new Error(over === "blocks" ? full : `A page holds at most ${MAX.chars.toLocaleString("en-US")} characters. Start another page for the rest.`);
  return edit;
}

/** The most characters a link's address has. */
export const MAX_LINK = 2000;
/**
 * Where the link whose address starts at `start` ends: its ")", or -1. An address can hold pairs of parentheses, as
 * agents and other apps write them. Pages wrote a "(" as it is and its ")" as "%29" until Dec 2026, also a "(" with no
 * ")" at all: where a space or another link comes before every pair is closed, the link ends at the first ")". What else
 * marks words (*, ==, [) is found in addresses too, and ends none. The page reads and writes links with this
 * (inline.ts). With `beforeTitle`, stop at the space before a possible Markdown title.
 */
export function linkEnd(text: string, start: number, beforeTitle = false): number {
  let depth = 0;
  let first = -1;
  // Three times as long: each parenthesis can be written as three characters.
  for (let i = start; i < text.length && i - start <= 3 * MAX_LINK; i++) {
    const ch = text[i]!;
    if (ch === ")") {
      if (!depth) return i;
      if (first < 0) first = i;
      depth--;
    } else if (ch === "(") depth++;
    else if (depth && text.startsWith("%29", i)) depth--;
    else if (/\s/.test(ch)) {
      if (beforeTitle && !depth && i > start) return i;
      break;
    } else if (text.startsWith("](", i)) break;
  }
  return first < 0 ? text.indexOf(")", start) : first;
}

/** The words of a block's inline Markdown as the page reads them. */
const read = (text: string) => plain(fromMarkdown(text));
/** Whether the page reads every letter in `text` that `mine` and `now` kept or added, each changed from `from`. */
function allThere(text: string, from: string, mine: string, now: string): boolean {
  const [all, was, my, their] = [text, from, mine, now].map(read) as [string, string, string, string];
  const count = (words: string, ch: string) => words.split(ch).length;
  return [...new Set(my + their)].every((ch) => count(all, ch) >= count(my, ch) + count(their, ch) - count(was, ch));
}
/** Each line of a block's inline Markdown as the page reads it: its words, and the marks on each letter. */
function linesRead(text: string): { words: string; marks: number[] }[] {
  const runs = fromMarkdown(text);
  const marks = runs.flatMap((run) => new Array<number>(run.text.length).fill(run.marks));
  let at = 0;
  return plain(runs).split("\n").map((words) => ({ words, marks: marks.slice(at, (at += words.length + 1) - 1) }));
}
/**
 * Whether the marks still pair up in `text`, put together from `mine` and `now` line by line: each line says what it does
 * in one of the two, with the marks it has in both. In "**a\n**b**\nc**" the first bold ends in the second one's start.
 */
function pairUp(text: string, mine: string, now: string): boolean {
  const had = new Map<string, number[]>();
  for (const { words, marks } of [...linesRead(mine), ...linesRead(now)]) had.set(words, had.get(words)?.map((m, i) => m & marks[i]!) ?? marks);
  return linesRead(text).every(({ words, marks }) => had.get(words)?.every((m, i) => (m & marks[i]!) === m));
}

/** What a letter has besides itself: each mark, then its link, its color and the color it stands on. */
type Dress = readonly (string | undefined)[];
const looksOf = (text: string): Dress[] =>
  fromMarkdown(text).flatMap((run) => new Array<Dress>(run.text.length).fill([...MARKS.map((mark) => (run.marks & BIT[mark] ? mark : undefined)), run.href, run.color, run.bg]));
/** What all of `looks` have. */
const shared = (looks: Dress[]): Dress => (looks[0] ?? []).map((had, k) => (looks.every((look) => look[k] === had) ? had : undefined));
/** Where a text differs from another: `inWord`, in letters of one word. `first` to `last`: the words that may as well be the ones taken out, as one of the two "Sam" in "Sam and Sam". */
type Apart = Hunk & { first: number; last: number; inWord?: true };
/**
 * Where `b` differs from `a`, word by word: two words that share a letter are still two words. One that somebody only wrote
 * in, or that stays mostly the same ("plan" to "plans"), is the same word, and differs in the letters that changed. Another
 * number is another one.
 */
function wordsApart(a: string, b: string): Apart[] {
  const [wa, wb] = [wordsOf(a), wordsOf(b)];
  const d = stretch(wa, wb);
  const offsets = (words: string[]) => words.reduce((at, word) => (at.push(at.at(-1)! + word.length), at), [0]);
  const [oa, ob] = [offsets(wa), offsets(wb)];
  return hunksOf(wa.slice(d.from, d.to), wb.slice(d.from, d.toB)).map((h) => {
    let [first, last] = [h.from + d.from, h.to + d.from];
    const at = { from: oa[first]!, to: oa[last]!, fromB: ob[h.fromB + d.from]!, toB: ob[h.toB + d.from]! };
    if (h.to > h.from && h.toB > h.fromB) {
      const [was, now] = [a.slice(at.from, at.to), b.slice(at.fromB, at.toB)];
      let { from, to, toB } = stretch(was, now);
      const put = from === to;
      if ((put || 2 * (from + was.length - to) > Math.max(was.length, now.length)) && !/^\p{N}+$/u.test(was)) {
        // What is put before or after a word is the word's: the letter it comes to is counted in.
        if (put && from === was.length) from--;
        else if (put && !from) [to, toB] = [1, toB + 1];
        return { from: at.from + from, to: at.from + to, fromB: at.fromB + from, toB: at.fromB + toB, first: at.from + from, last: at.from + (put ? from : to), inWord: true };
      }
    } else if (h.to > h.from) {
      const n = last - first;
      while (first && wa[first - 1] === wa[first - 1 + n]) first--;
      while (last < wa.length && wa[last] === wa[last - n]) last++;
    }
    return { ...at, first: oa[first]!, last: oa[last]! };
  });
}
/** The looks of a text's letters on those of another, `apart` from it: a letter put in place of others has what they all had, and one put between two what both have. */
function lookOn(looks: Dress[], apart: Hunk[]): Dress[] {
  const out: Dress[] = [];
  let at = 0;
  for (const h of apart) {
    out.push(...looks.slice(at, h.from));
    const there = h.to > h.from ? looks.slice(h.from, h.to) : [looks[h.from - 1] ?? [], looks[h.from] ?? []];
    out.push(...new Array<Dress>(h.toB - h.fromB).fill(shared(there)));
    at = h.to;
  }
  return out.concat(looks.slice(at));
}
/** Whether `text` still has each mark, link and color that `side` put on its words since `from`, and a word it put it on. A space may go without. */
function dressed(text: string, from: string, side: string): boolean {
  const [words, all] = [read(side), read(text)];
  const before = lookOn(looksOf(from), wordsApart(read(from), words));
  const put = looksOf(side).map((look, i) => look.map((had, k) => (had !== before[i]?.[k] ? had : undefined)));
  if (!put.some((look) => look.some(Boolean))) return true;
  const looks = looksOf(text);
  const apart = wordsApart(words, all);
  if (!lookOn(put, apart).every((look, i) => !all[i]!.trim() || look.every((had, k) => had === undefined || had === looks[i]![k]))) return false;
  const gone = new Set<number>();
  for (const h of apart) for (let i = h.first; i < h.last; i++) gone.add(i);
  for (let k = 0; k < MARKS.length + 3; k++) {
    for (let i = 0, end = 0; i < put.length; i = Math.max(end, i + 1)) {
      if (put[i]![k] === undefined) continue;
      for (end = i; put[end]?.[k] === put[i]![k]; ) end++;
      const on = words.slice(i, end);
      // A person or a day tagged is the words it was put on: on others it is somebody else, or another day.
      if (k === MARKS.length && isTag(put[i]![k]) && apart.some((h) => (h.inWord || h.last > h.first) && h.from < end && h.to > i)) return false;
      // Of words that others took the place of, it was on some letters only: nothing says on which it is now.
      if (apart.some((h) => h.last > h.first && h.toB > h.fromB && h.from < end && h.to > i && (h.from < i || h.to > end))) return false;
      // Of words, a word stays, not just the comma between them.
      const says = /[\p{L}\p{N}]/u.test(on) ? /[\p{L}\p{N}]/u : /\S/;
      if (says.test(on) && !says.test(on.split("").filter((_, n) => !gone.has(i + n)).join(""))) return false;
    }
  }
  return true;
}
/** Whether each mark, link and color in `text` is on a word that `mine` or `now` has it on. */
function placed(text: string, mine: string, now: string): boolean {
  const [my, their] = [mine, now].map((side) => lookOn(looksOf(side), wordsApart(read(side), read(text)))) as [Dress[], Dress[]];
  return looksOf(text).every((look, i) => look.every((has, k) => has === undefined || has === my[i]?.[k] || has === their[i]?.[k]));
}
/**
 * The words of `words`, which is `mine` or `now`, with what each of the two changed in how they look since `from`: marks, links and
 * colors. The other one says the same, or what `from` does. On a word both wrote, what either has stays: one typed anew is no mark
 * taken away. Undefined where both put another link or color on a letter.
 */
function dress(words: string, from: string, mine: string, now: string): string | undefined {
  const said = read(words);
  const [was, my, their] = [from, mine, now].map((text) => lookOn(looksOf(text), wordsApart(read(text), said))) as [Dress[], Dress[], Dress[]];
  const anew = new Set<number>();
  if (read(mine) === read(now)) for (const h of lineHunks(read(from), said, wordsOf)) for (let i = h.fromB; i < h.toB; i++) anew.add(i);
  const runs: Run[] = [];
  for (const [i, ch] of said.split("").entries()) {
    // The second half of an emoji is as its first.
    const last = runs.at(-1);
    if (last && /[\uDC00-\uDFFF]/.test(ch)) {
      last.text += ch;
      continue;
    }
    const look: (string | undefined)[] = [];
    for (let k = 0; k < MARKS.length + 3; k++) {
      const [had, a, b] = [was[i]?.[k], my[i]?.[k], their[i]?.[k]];
      if (a !== had && b !== had && a !== b && a && b) return undefined;
      look.push(anew.has(i) && (!a || !b) ? (a ?? b) : a === had ? b : b === had ? a : (a ?? b));
    }
    const [href, color, bg] = look.slice(MARKS.length);
    runs.push({ text: ch, marks: MARKS.reduce((sum, mark, k) => sum + (look[k] ? BIT[mark] : 0), 0), href, color: colorOf(color), bg: colorOf(bg) });
  }
  return toMarkdown(runs);
}

/** A sandbox's files, changed twice from `from`: file by file. Undefined where both changed the same words of one, or one changed a file the other took away. */
function bothFiles(from: string, mine: string, now: string): string | undefined {
  const [was, my, their] = [from, mine, now].map((text) => new Map(sandboxFiles(text).map((f) => [f.path, f.text]))) as [Map<string, string>, Map<string, string>, Map<string, string>];
  const files: SandboxFile[] = [];
  for (const path of new Set([...my.keys(), ...their.keys()])) {
    const [before, a, b] = [was.get(path), my.get(path), their.get(path)];
    const laid = before === undefined || a === undefined || b === undefined || a === b ? undefined : rebase(before, a, b);
    const text = a === before ? b : b === before || a === b ? a : laid && !laid.lost ? laid.text : null;
    if (text === null) return undefined;
    if (text !== undefined) files.push({ path, text });
  }
  return sandboxText(files);
}

/** Use the layout of whoever rearranged the grid. Two different new layouts stand separately. */
function bothBoxes(from: Block, mine: Block, now: Block): Block | undefined {
  const grid = (b: Block, before?: Block) => {
    const boxes = gridRows(b.text);
    const flat = boxes.flat();
    const identified = validBoxes(flat.length, b.boxIds) ? b : boxesWithIds(b, before);
    const ids = identified.boxIds!;
    const cells = new Map(ids.map((id, i) => [id, flat[i]!]));
    let i = 0;
    const rows = boxes.map((row) => row.map(() => ids[i++]!));
    return { cells, rows, guess: (id: string) => guessOf(identified, id), layout: JSON.stringify(rows) };
  };
  const was = grid(from);
  const [my, their] = [grid(mine, from), grid(now, from)];
  if (my.layout !== was.layout && their.layout !== was.layout && my.layout !== their.layout) return undefined;
  const [changed, other] = my.layout === was.layout ? [their, my] : [my, their];
  const { rows } = changed;
  // A deleted box somebody wrote in stays by its neighbours, or in its own row if the whole row went.
  for (const [r, row] of was.rows.entries()) {
    for (const [c, id] of row.entries()) {
      const cell = other.cells.get(id);
      const had = was.cells.get(id)!;
      if (changed.cells.has(id) || !cell || (cell.name === had.name && cell.html === had.html)) continue;
      const beside = rows.find((line) => line.some((key) => row.includes(key)));
      if (!beside) rows.splice(r, 0, [id]);
      else {
        const next = beside.findIndex((key) => row.indexOf(key) > c);
        beside.splice(next < 0 ? beside.length : next, 0, id);
      }
    }
  }
  const boxIds = rows.flat();
  if (boxIds.length > GRID.cells || rows.some((row) => row.length > GRID.across)) return undefined;
  let touch = false;
  const laid = (text: string, a: string, b: string) => {
    if (a === b) return a;
    if (a === text || b === text) return a === text ? b : a;
    const [m, t] = [stretch(text, a), stretch(text, b)];
    if (m.to < t.from) return a.slice(0, m.toB) + b.slice(m.to);
    touch ||= m.from <= t.to;
    return b.slice(0, t.toB) + a.slice(t.to);
  };
  const guessedBoxIds: string[] = [];
  const cells = rows.map((row) => row.map((id) => {
    const [previous, m, t] = [was.guess(id), my.guess(id), their.guess(id)];
    const [had, a, b] = [was.cells.get(id), my.cells.get(id), their.cells.get(id)];
    const guess = !a ? t : !b || m !== previous ? m : t;
    if (guess) guessedBoxIds.push(guess);
    if (!a || !b) return (a ?? b)!;
    if (!had) {
      touch ||= a.name !== b.name || a.html !== b.html;
      return a;
    }
    if (a.name === b.name && a.html === b.html) return a;
    // A guess newer than the common base may be a replacement, even with similar HTML. Where one side still has the box as it was in the base, the other's change is of that very box.
    const changed = (cell: Cell) => cell.name !== had.name || cell.html !== had.html;
    touch ||= (m !== previous || t !== previous) && changed(a) && changed(b);
    return { name: laid(had.name, a.name, b.name), html: laid(had.html, a.html, b.html) };
  }));
  if (touch || cells.flat().some((cell) => cell.name.length > GRID.name)) return undefined;
  return block({ ...mine, text: gridText(cells), boxIds, guessedBoxIds: guessedBoxIds.length ? guessedBoxIds : undefined });
}

/** `mine` and `now`, each changed from `from`, as one block's words with both changes. Undefined where both changed the same ones. */
function both(kind: Kind, from: string, mine: string, now: string): string | undefined {
  if (mine === from) return now;
  if (now === from || now === mine) return mine;
  // Every kind by its name: one whose text is JSON is never laid together as if it were words.
  switch (kind) {
    case "sandbox":
      return bothFiles(from, mine, now);
    // Grid boxes and table rows are told apart by their ids (BLOCKS).
    case "grid":
    case "table":
    case "app":
    case "media":
    case "divider":
      return undefined;
    case "code":
    case "math":
    case "example": {
      const laid = rebase(from, mine, now);
      return laid.lost ? undefined : laid.text;
    }
    case "text":
    case "h1":
    case "h2":
    case "h3":
    case "bullet":
    case "number":
    case "todo":
    case "quote":
    case "callout": {
      // Where one of them only marked the words (bold, a link), the page still reads the other's; where both say the same, that.
      const alike = read(mine) === read(now);
      const words = alike || read(mine) === read(from) ? now : read(now) === read(from) ? mine : undefined;
      const stands = (text: string) => dressed(text, from, mine) && dressed(text, from, now) && placed(text, mine, now);
      const fits = (text: string) => (words === undefined ? allThere(text, from, mine, now) : read(text) === read(words));
      const laid = rebase(from, mine, now);
      if (!laid.lost && (!laid.lines || pairUp(laid.text, mine, now)) && ((laid.lines && !alike) || fits(laid.text)) && stands(laid.text)) return laid.text;
      const marked = words === undefined ? undefined : dress(words, from, mine, now);
      return marked !== undefined && fits(marked) && stands(marked) ? marked : undefined;
    }
    default:
      return kind satisfies never;
  }
}

/** The table `mine`, changed from `from`, without what can't stand beside `now` (tableBeside): as it is where they are not three tables, or there is nothing to change. */
export function tableApart(from: Block | undefined, mine: Block, now: Block): Block {
  const [was, my, there] = [from && tableIn(from), tableIn(mine), tableIn(now)];
  if (!was || !my || !there || same(mine, now)) return mine;
  const { rows, ids } = tableBeside(was, my, there);
  return { ...mine, text: tableText(rows), ids };
}

/** How two people's changes to one block are laid together (alto-ui/lay-blocks). */
export const BLOCKS: Blocks<Block> = {
  words: (b) => (SOLIDS.includes(b.kind) ? undefined : b.text),
  reworded: (b, text) => ({ ...b, text }),
  says: (b) => b.text,
  same,
  max: MAX.text,
  most: MAX.blocks,
  both(from, mine, now, skipped) {
    // Words and a table (or a rule) are not laid together.
    if (mine.kind !== now.kind && (SOLIDS.includes(mine.kind) || SOLIDS.includes(now.kind))) return undefined;
    try {
      if (mine.kind === "grid" && from.kind === "grid") return bothBoxes(from, mine, now);
      const was = tableIn(from);
      const [my, there] = [tableIn(mine, was), tableIn(now, was)];
      if (was && my && there) {
        const { rows, ids } = laidTables(was, my, there);
        return block({ ...now, text: tableText(rows), ids });
      }
      const text = both(mine.kind, from.text, mine.text, now.text);
      return text === undefined ? undefined : block({ ...eitherWay(from, mine, now, skipped), text });
    } catch {
      // Too long together, or no such block any more, or one that was words before both made it something else.
      return undefined;
    }
  },
};

/**
 * Makes the edit in `page`, in place, and answers the ids of the blocks it changed or took away, which are more than it
 * names where its words were laid together with somebody else's. A browser lays its own over what the file has with
 * this too, so both sides come to the same page.
 */
export function apply(page: Page, edit: Edit) {
  const title = edit.title === undefined ? page.title : titleAfter(page, edit);
  if (title !== page.title) page.title = title;
  for (const key of besideIn(edit)) setBeside(page, edit, key);
  for (const path of Object.keys(edit.files ?? {})) {
    const text = fileAfter(page, edit, path);
    if (text === undefined) delete page.files[path];
    else if (page.files[path] !== text) page.files[path] = text;
  }
  return layBlocks(page, edit, BLOCKS);
}

/** Of the ids in both lists, the ones that changed place: all but the most that kept their order (a longest rising run). */
function moved(before: string[], after: string[]): Set<string> {
  const at = new Map(before.map((id, i) => [id, i]));
  const places = after.flatMap((id) => at.get(id) ?? []);
  // Patience sorting: ends[k] is where in `places` the best run of k + 1 ends; from[i] is the one before i in its run.
  const ends: number[] = [];
  const from: number[] = [];
  places.forEach((place, i) => {
    let lo = 0;
    for (let hi = ends.length; lo < hi; ) {
      const mid = (lo + hi) >> 1;
      if (places[ends[mid]!]! < place) lo = mid + 1;
      else hi = mid;
    }
    from[i] = lo ? ends[lo - 1]! : -1;
    ends[lo] = i;
  });
  const kept = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = from[i]!) kept.add(places[i]!);
  return new Set(places.filter((place) => !kept.has(place)).map((place) => before[place]!));
}

/**
 * What turns the blocks `before` into `after`: the ones that are new or differ, where the new and moved ones go, and
 * the ones that went. Only those are placed, so someone else's moves of other blocks stay; `from` is what they were, so
 * someone else's words in them do too.
 */
export function diff(before: Block[], after: Block[], moving?: ReadonlySet<string>): Edit {
  const was = new Map(before.map((b) => [b.id, b]));
  const ids = new Set(after.map((b) => b.id));
  const shifted = moving ?? moved(before.map((b) => b.id), after.map((b) => b.id));
  const put = after.filter((b) => !same(was.get(b.id), b));
  const place = placements(before, after, shifted);
  const remove = before.filter((b) => !ids.has(b.id)).map((b) => b.id);
  const from = [...put.map((b) => b.id), ...remove].flatMap((id) => was.get(id) ?? []);
  return { ...(put.length && { put }), ...(place.length && { place }), ...(remove.length && { remove }), ...(from.length && { from }) };
}
