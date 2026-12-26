// What a page's tools say of themselves and take, for both who use them: the file's MCP server, for agents (host.ts),
// and the assistant in the page, which changes the page as the person it works for (src/assistant.ts). One wording, so
// an agent and the assistant are told the same thing about the same page.
import { BACKGROUNDS } from "alto-ui/kit/bg-colors";
import { COLORS, COMMENTS, KINDS, MAX } from "./doc";
import { GLYPHS } from "./glyphs";

export const INLINE = "Inline Markdown: **bold**, *italic*, <u>underline</u>, ~~struck~~, ==highlighted==, `code`, [words](https://…), [a page's name](page:<that page's file id>) for a link to another of the person's pages, <color red>words in a color</color> and <bg yellow>words on one</bg> (gray, brown, orange, yellow, green, blue, purple, pink or red); a backslash before one of \\ * ~ ` [ ] < = writes it plainly.";

/** What a page is, in a few lines: an MCP server's instructions begin with it, and so does what the assistant is told. */
export const GUIDE = `A page of writing: a title, an icon and a cover if it has them, and blocks in order (${KINDS.join(", ")}). read gives them. edit changes them by block id: put adds or replaces whole blocks, place moves them, remove deletes them. A block's text is inline Markdown; write a list as one block per row.`;

export const BLOCK = {
  type: "object",
  properties: {
    id: { type: "string", description: "1 to 64 letters, digits, - or _. Make one up for a new block." },
    kind: { type: "string", enum: [...KINDS], description: "text is a paragraph; bullet, number and todo are rows of a list; divider is a line across the page; callout is a note that stands out; math is an equation; sandbox is a small web page shown over its files; table is rows of cells." },
    text: { type: "string", description: `Its words. ${INLINE} A code block's are plain, with its line breaks. A math block's are its equation in LaTeX, plain too, with no $ around it: E = mc^2. A sandbox's are its files as JSON, a list of [path, text] pairs with each file's text plain: [["index.html","<link rel=stylesheet href=src/styles.css><h1>Hi</h1><script src=src/main.js></script>"],["src/main.js","…"],["src/styles.css","…"]]. index.html is the page shown, with the stylesheets, scripts and images it names by their paths among the files; a script's import of another file is not followed. HTML alone is taken as index.html. It is shown without scripts until a person presses Run. A table's are its rows as JSON, each a list of its cells' plain words, the first row its headings: [["Name","Due"],["Ana","4 March"]]. A divider has none.` },
    checked: { type: "boolean", description: "A ticked to-do (kind todo)." },
    indent: { type: "integer", description: `How far in a list's row is set, 0 to ${MAX.indent} (bullet, number, todo).` },
    color: { type: "string", enum: [...COLORS], description: "The color of a callout's ground (kind callout). Without it, the plain one." },
    ink: { type: "string", enum: [...COLORS], description: "The color of a callout's words and of its mark (kind callout). Without it, the page's own." },
    icon: { type: "string", description: 'A callout\'s icon (kind callout): one emoji, or a glyph by its name as "glyph:idea", of the names the page\'s icon takes. Without it, the mark of a note.' },
  },
  required: ["id", "kind"],
} as const;

export const READ = {
  description: `The page's title, its icon and cover ("" for none), whether it is pinned, the page it is a subpage of (parent, a file's id, "" for none), its tags, whether its details show under its title (details), when it was first written on (created, in milliseconds, 0 if never) and by whom (author, their id in this app), its blocks, in order, and the comments beside it (comments: each its id, author, at, text, and agent where an agent wrote it; an answer names its thread's first comment as parent; a thread's first may name the block and the words it is about, and is resolved once settled; reactions are who answered it with which emoji). ${INLINE}`,
  parameters: { type: "object", properties: {} },
};

/** What adding a comment takes, and what settling a thread does: the same for the file's MCP server and the page's assistant. */
export const COMMENT = {
  description: `Adds a comment beside the page, for the people on it: a new thread, about the page or about some words of it, or an answer in a thread. It changes nothing on the page itself. The same comment sent twice is added once. Answers how many comments the page has.`,
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "1 to 64 letters, digits, - or _. Make one up for a new comment." },
      text: { type: "string", description: `The comment's words, plain: 1 to ${COMMENTS.text} characters.` },
      parent: { type: "string", description: "For an answer: the id of the first comment of the thread it answers." },
      block: { type: "string", description: "For a new thread about some words: the id of the block they are in." },
      quote: { type: "string", description: `For a new thread about some words: those words, as the block has them, at most ${COMMENTS.quote} characters.` },
    },
    required: ["id", "text"],
  },
};
export const RESOLVE = {
  description: "Settles a thread of comments, which puts it out of the way, or opens it again. Answers how many threads are open.",
  parameters: {
    type: "object",
    properties: {
      id: { type: "string", description: "The id of the thread's first comment." },
      resolved: { type: "boolean", description: "true settles it, false opens it again." },
    },
    required: ["id", "resolved"],
  },
};

export const EDIT = {
  description: `Changes the page. put: blocks that are new or changed, whole (a new one goes last unless place names it). place: where blocks go, one after another, each after another block's id or first (null). remove: ids. A page holds at most ${MAX.blocks} blocks of ${MAX.text} characters, ${MAX.chars} in all. The same edit sent twice changes nothing more. Answers how many blocks the page has.`,
  parameters: {
    type: "object",
    properties: {
      title: { type: "string", description: `One line of at most ${MAX.title} characters.` },
      icon: { type: "string", description: `What is shown over the title: one emoji, or one of the page's glyphs as "glyph:<name>" (${GLYPHS.map((g) => g.name).join(", ")}). "" takes it away.` },
      cover: { type: "string", description: `The wallpaper over the title, by name: ${Object.keys(BACKGROUNDS).join(", ")}. "" takes it away.` },
      coverMotion: { type: "boolean", description: "Whether the cover flows slowly. Off, it holds still." },
      pinned: { type: "boolean", description: "Whether the page is pinned, for everyone on it." },
      parent: { type: "string", description: 'The page this one is a subpage of, by that page\'s file id. "" makes it a page of its own.' },
      tags: { type: "array", items: { type: "string" }, description: `All of the page's tags, as they are to be: at most ${MAX.tags}, each one line of at most ${MAX.tag} characters.` },
      details: { type: "boolean", description: "Whether the page's details show under its title: its tags, when it was made and by whom." },
      put: { type: "array", items: BLOCK },
      place: { type: "array", items: { type: "object", properties: { id: { type: "string" }, after: { type: ["string", "null"] } }, required: ["id", "after"] } },
      remove: { type: "array", items: { type: "string" } },
    },
  },
};
