// A Pages file's page, for both sides: the file keeps it (host.ts) and the page lays its own edits over it until the
// file has them (src/main.tsx). A page is a title, an icon and a cover if it has them, whether it is pinned, and blocks
// in an order. Every change is an Edit, which names blocks
// by id: two people's edits to different blocks both stay, and on one block the last one wins.
//
// A block's words are inline Markdown, so a person's bold and an agent's are the same text (src/inline.ts reads and
// writes it for the page):
//
//   **bold**   *italic*   <u>underline</u>   ~~struck~~   ==highlighted==   `code`   [words](https://example.com)
//   <color red>words in a color</color>   <bg yellow>words on one</bg>   (COLORS, below, has the colors' names)
//   [a page's name](page:<its file's id>)   a link to another page
//
// A backslash before one of \ * ~ ` [ ] < = writes it plainly, and a line break inside a block is "\n". A code block's
// words are plain: nothing in them is a mark. So are a math block's, which are LaTeX: the page shows the equation they
// write. A sandbox's are its files as JSON, a list of each one's path and its text, plain too:
// [["index.html","<h1>Hi</h1>"],["src/main.js","…"]]. Its index.html is a page the app shows, with the files it
// names beside it, and its scripts run once a person presses Run; HTML alone is that one page (sandboxFiles). A callout's are inline Markdown, as a paragraph's: it is a note set apart on a ground of its own. A table's are its rows as JSON, each a list of its cells'
// words, the first row its headings: [["Name","Due"],["Ana","4 March"]]. Its cells are plain too.

export const KINDS = ["text", "h1", "h2", "h3", "bullet", "number", "todo", "quote", "callout", "code", "math", "sandbox", "table", "divider"] as const;
export type Kind = (typeof KINDS)[number];

/** The colors by their names: what words are written in and stand on (src/inline.ts), and the ground a callout has. The page draws each in its own light and dark. */
export const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"] as const;
export type Color = (typeof COLORS)[number];

/** The kinds whose text is code, kept as it is typed: no marks, no links. */
export const CODES: readonly Kind[] = ["code", "math"];
/** The kinds that are one thing on the page, with no caret in them: picked, moved and deleted whole. */
export const SOLIDS: readonly Kind[] = ["table", "sandbox", "divider"];

/** The most a table holds. Its JSON is a block's text, so MAX.text bounds it too. */
export const TABLE = { rows: 200, columns: 20 };
/** A table's text for these rows: every row as wide as the widest, and at least one cell. */
export function tableText(rows: readonly (readonly string[])[]): string {
  const wide = Math.max(1, ...rows.map((r) => r.length));
  return JSON.stringify((rows.length ? rows : [[]]).map((r) => Array.from({ length: wide }, (_, i) => r[i] ?? "")));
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

export type Block = {
  id: string;
  kind: Kind;
  /** Its words, as inline Markdown; a code block's are plain; a table's are its rows (tableText) and a sandbox's its files (sandboxText). A divider's is "". */
  text: string;
  /** A ticked to-do. */
  checked?: true;
  /** How far in a list's row is set, from 1. Left out at the edge. */
  indent?: number;
  /**
   * A callout's look: the color of its ground (color), the color of its words and its mark (ink), and its icon, one
   * emoji or a glyph as a page's. Each is left out for the plain one: the sunken ground, the page's ink, a note's mark.
   */
  color?: Color;
  ink?: Color;
  icon?: string;
};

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
  /** Its tags, in the order they were given: a word or a few each. */
  tags: string[];
  /** When it was first written on, in milliseconds, and who wrote then (their id in this app). 0 and "" while nobody has: the file says, not an edit. */
  created: number;
  author: string;
  blocks: Record<string, Block>;
  order: string[];
};

/** The assistant's page header and both read tools share these fields. The live state also carries comments and peers. */
export function metadataOf(page: Page): Omit<Page, "blocks" | "order"> {
  const { title, icon, cover, coverMotion, pinned, parent, details, tags, created, author } = page;
  return { title, icon, cover, coverMotion, pinned, parent, details, tags, created, author };
}

export type Edit = {
  title?: string;
  /** "" takes it away. */
  icon?: string;
  /** "" takes it away. */
  cover?: string;
  coverMotion?: boolean;
  pinned?: boolean;
  /** "" makes it a page of its own. */
  parent?: string;
  details?: boolean;
  /** All of its tags, as they are to be. */
  tags?: string[];
  /** Blocks that are new or changed, whole. A new one goes last unless `place` names it. */
  put?: Block[];
  /** Where blocks go, one after another: after that block, or first (null). One whose `after` is gone stays where it is. */
  place?: { id: string; after: string | null }[];
  remove?: string[];
};

// `chars` is all the blocks' text together. The file's host loads the whole page (SQLite's rows, then its blocks) and
// builds a browser's snapshot of it: about 6 bytes a character in CJK, so 2,000,000 is some 13 MB of a 128 MB isolate.
export const MAX = { title: 200, text: 20_000, blocks: 2000, chars: 2_000_000, indent: 4, tags: 12, tag: 32 };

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
  return value;
};

/**
 * A comment on the page: the first of a thread, about the page or about some words of it, or an answer in a thread.
 * Comments are beside the page, not in it: an Edit doesn't touch them, and taking an edit back doesn't either.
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
   * into the block's words they began when it was written (from), which tells them from the same words elsewhere in
   * the block. The block may be gone since, or its words changed.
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
/** What a comment can be answered with in one press. */
export const REACTIONS = ["👍", "❤️", "😄", "🎉", "👀", "🙏", "🔥", "✅"];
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
export function editComment(comments: Comment[], which: string, words: unknown, at: number): Comment | undefined {
  const text = typeof words === "string" ? words.trim() : "";
  if (!text || text.length > COMMENTS.text) throw new Error(`A comment is 1 to ${COMMENTS.text.toLocaleString("en-US")} characters.`);
  const comment = comments.find((c) => c.id === which);
  if (!comment || comment.text === text) return undefined;
  comment.text = text;
  comment.edited = at;
  return comment;
}
/** Gives a comment one of REACTIONS from someone, or takes theirs back where they had given it. The comment as it is then, or undefined where there is none or the reaction isn't one. */
export function reactComment(comments: Comment[], which: string, reaction: unknown, by: string): Comment | undefined {
  const comment = comments.find((c) => c.id === which);
  if (!comment || typeof reaction !== "string" || !REACTIONS.includes(reaction)) return undefined;
  const given = comment.reactions?.[reaction] ?? [];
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

/** What a sandbox holds at most: its files, and the letters of one's path. */
export const SANDBOX = { files: 24, path: 80 };
/** One of a sandbox's files: where it is, folders and name with a stroke between them, and what it holds. */
export type SandboxFile = { path: string; text: string };
/** A file's path: names of letters, digits, . - and _ with a stroke between them, none of them only dots. */
const PATH = /^(?!\.+(\/|$))(?!.*\/\.+(\/|$))[\w.-]+(\/[\w.-]+)*$/;
/** Why a path can't be a sandbox file's, in words for whoever wrote it; undefined when it can. */
export const pathProblem = (path: string): string | undefined =>
  path.length > SANDBOX.path || !PATH.test(path) ? `A file's path is at most ${SANDBOX.path} letters, digits, . - or _, with / between its folders: src/main.js.` : undefined;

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
/** A sandbox's text from its files: how the page keeps it, so two that hold the same are the same text. */
export const sandboxText = (files: SandboxFile[]): string => JSON.stringify([...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)).map((f) => [f.path, f.text]));

/** A block as the page keeps it, from what a caller sent: only what its kind holds, so two that look alike are alike. */
export function block(input: unknown): Block {
  const b = (typeof input === "object" && input ? input : {}) as { [K in keyof Block]?: unknown };
  const kind = KINDS.find((k) => k === b.kind);
  if (!kind) throw new Error(`A block's kind is one of ${KINDS.join(", ")}.`);
  if (kind === "divider") return { id: id(b.id), kind, text: "" };
  const given = b.text ?? "";
  if (typeof given !== "string" || given.length > MAX.text) throw new Error(`A block holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
  // A table is kept as tableText writes it, so two that hold the same are the same text. One with no text is one cell.
  // A sandbox is kept as sandboxText writes it, the same way: HTML alone becomes its one page.
  const text = kind === "table" ? tableText(given ? tableRows(given) : []) : kind === "sandbox" ? sandboxText(sandboxFiles(given)) : given;
  // What is kept can be longer than what was sent: JSON's quotes and escapes.
  if (text.length > MAX.text) throw new Error(`A block holds at most ${MAX.text.toLocaleString("en-US")} characters.`);
  const indent = LISTS.includes(kind) && Number.isInteger(b.indent) ? Math.min(Math.max(b.indent as number, 0), MAX.indent) : 0;
  const color = kind === "callout" ? COLORS.find((c) => c === b.color) : undefined;
  const ink = kind === "callout" ? COLORS.find((c) => c === b.ink) : undefined;
  const icon = kind === "callout" && typeof b.icon === "string" && (EMOJI.test(b.icon) || GLYPH.test(b.icon)) ? b.icon : undefined;
  return { id: id(b.id), kind, text, ...(kind === "todo" && b.checked === true && { checked: true as const }), ...(indent > 0 && { indent }), ...(color && { color }), ...(ink && { ink }), ...(icon && { icon }) };
}

/** A callout's look, of a block or on its own. */
export type Look = Pick<Block, "color" | "ink" | "icon">;
export const lookOf = (b: Look): Look => ({ color: b.color, ink: b.ink, icon: b.icon });
export const sameLook = (a: Look, b: Look): boolean => a.color === b.color && a.ink === b.ink && a.icon === b.icon;

/** Whether two blocks hold the same. */
export const same = (a: Block | undefined, b: Block | undefined): boolean => a === b || (!!a && !!b && a.id === b.id && a.kind === b.kind && a.text === b.text && a.checked === b.checked && a.indent === b.indent && sameLook(a, b));

/**
 * An Edit read from what a caller sent, for the page it is about to change: only what a page holds, within MAX, and
 * nothing empty. Throws an Error that says what is wrong with it.
 */
export function readEdit(input: unknown, page: Page): Edit {
  const e = (typeof input === "object" && input ? input : {}) as { [K in keyof Edit]?: unknown };
  const edit: Edit = {};
  if (e.title !== undefined) {
    if (typeof e.title !== "string" || e.title.length > MAX.title || e.title.includes("\n")) throw new Error(`A title is one line of at most ${MAX.title} characters.`);
    edit.title = e.title;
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
    if (tags.some((tag) => !tag || tag.length > MAX.tag || tag.includes("\n"))) throw new Error(said);
    // One of each: a tag given twice is the first of the two.
    edit.tags = tags.filter((tag, i) => tags.indexOf(tag) === i);
  }
  for (const flag of ["coverMotion", "pinned", "details"] as const) {
    if (e[flag] === undefined) continue;
    if (typeof e[flag] !== "boolean") throw new Error(`${flag} is true or false.`);
    edit[flag] = e[flag];
  }
  const put = list(e.put, "put").map(block);
  const place = list(e.place, "place").map((p) => {
    const { id: which, after } = (typeof p === "object" && p ? p : {}) as { id?: unknown; after?: unknown };
    return { id: id(which), after: after === null || after === undefined ? null : id(after) };
  });
  const remove = list(e.remove, "remove").map(id);
  const made = new Set(put.filter((b) => !page.blocks[b.id]).map((b) => b.id));
  if (page.order.length + made.size - new Set(remove.filter((r) => page.blocks[r])).size > MAX.blocks) throw new Error(`A page holds at most ${MAX.blocks.toLocaleString("en-US")} blocks.`);
  // What the blocks it names hold after it, less what they held. One that doesn't grow the page is let through, so a
  // page already past MAX.chars can be trimmed.
  const sizes = new Map(put.map((b) => [b.id, b.text.length]));
  for (const r of remove) sizes.set(r, 0);
  const grows = [...sizes].reduce((sum, [b, n]) => sum + n - (page.blocks[b]?.text.length ?? 0), 0);
  if (grows > 0 && page.order.reduce((sum, b) => sum + (page.blocks[b]?.text.length ?? 0), 0) + grows > MAX.chars)
    throw new Error(`A page holds at most ${MAX.chars.toLocaleString("en-US")} characters. Start another page for the rest.`);
  if (put.length) edit.put = put;
  if (place.length) edit.place = place;
  if (remove.length) edit.remove = remove;
  return edit;
}

/** Makes the edit in `page`, in place. Making it twice changes nothing more, so a browser lays its own over what the file has. */
export function apply(page: Page, edit: Edit): void {
  if (edit.title !== undefined && edit.title !== page.title) page.title = edit.title;
  if (edit.icon !== undefined && edit.icon !== page.icon) page.icon = edit.icon;
  if (edit.cover !== undefined && edit.cover !== page.cover) page.cover = edit.cover;
  if (edit.coverMotion !== undefined && edit.coverMotion !== page.coverMotion) page.coverMotion = edit.coverMotion;
  if (edit.pinned !== undefined && edit.pinned !== page.pinned) page.pinned = edit.pinned;
  if (edit.parent !== undefined && edit.parent !== page.parent) page.parent = edit.parent;
  if (edit.details !== undefined && edit.details !== page.details) page.details = edit.details;
  if (edit.tags !== undefined && edit.tags.join("\n") !== page.tags.join("\n")) page.tags = edit.tags;
  // The order is made here and set once: the file's state keeps and sends each set of it whole.
  const was = page.order;
  let order = [...was];
  for (const b of edit.put ?? []) {
    if (!page.blocks[b.id]) order.push(b.id);
    if (!same(page.blocks[b.id], b)) page.blocks[b.id] = b;
  }
  for (const { id, after } of edit.place ?? []) {
    if (!page.blocks[id] || id === after || (after !== null && !page.blocks[after])) continue;
    order = order.filter((o) => o !== id);
    order.splice(after === null ? 0 : order.indexOf(after) + 1, 0, id);
  }
  const gone = new Set((edit.remove ?? []).filter((id) => page.blocks[id]));
  for (const id of gone) delete page.blocks[id];
  if (gone.size) order = order.filter((o) => !gone.has(o));
  if (order.length !== was.length || order.some((o, i) => o !== was[i])) page.order = order;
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
 * the ones that went. Only those are placed, so someone else's moves of other blocks stay.
 */
export function diff(before: Block[], after: Block[]): Edit {
  const was = new Map(before.map((b) => [b.id, b]));
  const ids = new Set(after.map((b) => b.id));
  const shifted = moved(before.map((b) => b.id), after.map((b) => b.id));
  const put = after.filter((b) => !same(was.get(b.id), b));
  const place = after.flatMap((b, i) => (shifted.has(b.id) || !was.has(b.id) ? [{ id: b.id, after: after[i - 1]?.id ?? null }] : []));
  const remove = before.filter((b) => !ids.has(b.id)).map((b) => b.id);
  return { ...(put.length && { put }), ...(place.length && { place }), ...(remove.length && { remove }) };
}
