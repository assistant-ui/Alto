// What a page's tools say of themselves and take, for both who use them: the file's MCP server, for agents (host.ts),
// and the assistant in the page, which changes the page as the person it works for (src/assistant.ts). One wording, so
// an agent and the assistant are told the same thing about the same page.
import { BACKGROUNDS } from "alto-ui/kit/bg-colors";
import { COLORS, COMMENTS, FONTS, GRID, KINDS, MAX, PROJECT, SPACINGS } from "./doc";
import { GLYPHS } from "./glyphs";

const INLINE = "Inline Markdown: **bold**, *italic*, <u>underline</u>, ~~struck~~, ==highlighted==, `code`, [words](https://…), [a page's name](page:<that page's file id>) for a link to another of the person's pages, [@their name](person:<their id>) for somebody the page is shared with, tagged (an id is one read gives, such as a comment's author), [Dec 26, 2026](date:2026-12-26) for a day, which people change in a calendar, <color red>words in a color</color> and <bg yellow>words on one</bg> (gray, brown, orange, yellow, green, blue, purple, pink or red); a backslash before one of \\ * ~ ` [ ] < = writes it plainly.";

/** What a page is, in a few lines: an MCP server's instructions begin with it, and so does what the assistant is told. What an agent is to do is in each one's own words: anyone who edits a page writes what is on it. */
export const GUIDE = `A page of writing: a title, an icon and a cover if it has them, and blocks in order (${KINDS.join(", ")}). read gives them. edit changes them by block id: put adds or replaces whole blocks, place moves them, remove deletes them. A block's text is inline Markdown; write a list as one block per row. A page with files is a sandbox page: its files are code (React components and CSS) that every example block on it draws from, so a design system is written as a document with its components live in it. A page can also be a skill (skill): a way of doing something, written down for agents. Its title is the skill's name, skill says what it does and when to use it, and its blocks are how.`;

/** A block, as edit takes it. */
const BLOCK = {
  type: "object",
  properties: {
    id: { type: "string", description: "1 to 64 letters, digits, - or _. Make one up for a new block." },
    rev: { type: "string", description: "Of the block that is there under this id, as read or edit answered it. None for a new one." },
    kind: { type: "string", enum: [...KINDS], description: "text is a paragraph; bullet, number and todo are rows of a list; divider is a line across the page; callout is a note that stands out; math is an equation; sandbox is a small web page shown over its files; app is a page of another Alto app, live; grid is boxes of HTML in rows, each with its name, look and code; example is a component of the page's own files, live, with the code that uses it; media is a picture, a video, a sound or another file a person put on the page; table is rows of cells." },
    text: { type: "string", description: `Its words. ${INLINE} A code block's are plain, with its line breaks. A math block's are its equation in LaTeX, plain too, with no $ around it: E = mc^2. A sandbox's are its files as JSON, a list of [path, text] pairs with each file's text plain: [["index.html","<link rel=stylesheet href=src/styles.css><h1>Hi</h1><script src=src/main.js></script>"],["src/main.js","…"],["src/styles.css","…"]]. index.html is the page shown, with the stylesheets, scripts and images it names by their paths among the files; a script's import of another file is not followed. HTML alone is taken as index.html. With an App.tsx (or App.jsx, or either in src/) the sandbox is a React app instead: that file's default export is shown, and it may import the other files, react, react-dom, @ui-sdk/react/<part>, @hugeicons/react and @hugeicons/core-free-icons; every .css file is applied. It is shown without scripts until a person presses Run. An app's is that app's DID and the path of a page it lets others show: did:web:alto-os.com:apps:kit/components. A grid's are its rows as JSON, each a list of up to ${GRID.across} [name, html] pairs side by side, at most ${GRID.cells} in all, a name at most ${GRID.name} characters: [[["Button","<button class=solid-btn>Create</button>"],["Field","<label class=field><input></label>"]]]; each is drawn with the styles of Alto's kit, by its class names. An example's are the JSX that uses the page's files, and what they export is there by its name with no import: <Button tone="quiet">Save</Button>. For state or an import of its own it is a whole module instead, with an export default. It has the same packages as a React sandbox, every .css file of the page is applied, and it runs once a person presses Run on the page. A media block's says what its file is, as JSON (its id, name, type, size, and w and h of a picture or a video): only a person's upload makes one, and it is moved, copied or removed as it is. A table's are its rows as JSON, each a list of its cells' plain words, the first row its headings: [["Name","Due"],["Ana","4 March"]]. A divider has none.` },
    checked: { type: "boolean", description: "A ticked to-do (kind todo)." },
    indent: { type: "integer", description: `How far in a list's row is set, 0 to ${MAX.indent} (bullet, number, todo).` },
    start: { type: "integer", description: "The number a list starts at, 0 to 999999999, on its first row (kind number); on any other it is kept but doesn't show. Leave it out for 1. The rows after it count on, until a block that is no list's row, a row less far in, or one of another kind at their depth." },
    color: { type: "string", enum: [...COLORS], description: "The color of a callout's ground (kind callout). Without it, the plain one." },
    ink: { type: "string", enum: [...COLORS], description: "The color of a callout's words and of its mark (kind callout). Without it, the page's own." },
    icon: { type: "string", description: 'A callout\'s icon (kind callout): one emoji, or a glyph by its name as "glyph:idea", of the names the page\'s icon takes. Without it, the mark of a note.' },
  },
  required: ["id", "kind"],
  // strayField refuses another name, in words of its own.
  additionalProperties: true,
} as const;

export const READ = {
  description: `The page's title, its icon and cover ("" for none), whether it is pinned, the page it is a subpage of (parent, a file's id, "" for none), its tags, what it does and when to use it where it is a skill (skill, null where it is none), whether its details show under its title (details), when it was first written on (created, in milliseconds, 0 if never) and by whom (author, their id in this app), its blocks, in order, each with its rev, which edit asks for, the files its examples are made of, with their revs as fileRevs (files: each one's text by its path; {} where it is no sandbox page), and the comments beside it (comments: each its id, author, at, text, and agent where an agent wrote it; an answer names its thread's first comment as parent; a thread's first may name the block and the words it is about, and is resolved once settled; reactions are who answered it with which emoji). ${INLINE}`,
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
      from: { type: "integer", description: "How far into the block's words the quote begins, where they have it more than once." },
    },
    required: ["id", "text"],
    additionalProperties: false,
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
    additionalProperties: false,
  },
};

export const EDIT = {
  description: `Changes the page. put: blocks that are new or changed, whole (a new one goes last unless place names it). place: where blocks go, one after another, each after another block's id or first (null). remove: ids. files: the code its examples draw from, by path. A block or a file that has words is replaced or removed only as you read it: with a block's rev in put, in revs for those of remove, and in fileRevs for files. Where somebody has changed one since, nothing of the edit is done, and the refusal has what it says now, with its rev. A rev with one that somebody has deleted since is refused too. A page holds at most ${MAX.blocks} blocks of ${MAX.text} characters, ${MAX.chars} in all. The same edit sent twice changes nothing more. Answers how many blocks the page has, and the new revs of the blocks (revs) and files (fileRevs) it put. missing: ids in remove and place, after too, that are no block of the page; the rest is done.`,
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
      skill: { type: ["string", "null"], description: `What the skill does and when to use it, in one line of at most ${MAX.skill} characters: it makes the page a skill. null makes it an ordinary page.` },
      details: { type: "boolean", description: "Whether the page's details show under its title: its tags, when it was made and by whom." },
      look: {
        type: "object",
        description: "How the page is set, for everyone on it. Only what is named changes, and null is the plain one again. numbers: its headings are numbered. center: its icon and title are in the middle.",
        properties: {
          font: { type: ["string", "null"], enum: [...FONTS, null] },
          spacing: { type: ["string", "null"], enum: [...SPACINGS, null] },
          paper: { type: ["string", "null"], enum: [...COLORS, null], description: "The color it stands on." },
          numbers: { type: ["boolean", "null"] },
          center: { type: ["boolean", "null"] },
        },
        additionalProperties: false,
      },
      put: { type: "array", items: BLOCK },
      place: { type: "array", items: { type: "object", properties: { id: { type: "string" }, after: { type: ["string", "null"] } }, required: ["id", "after"], additionalProperties: false } },
      remove: { type: "array", items: { type: "string" } },
      revs: { type: "object", additionalProperties: { type: "string" }, description: "The rev of each block in remove, by its id." },
      fileRevs: { type: "object", additionalProperties: { type: "string" }, description: "The rev of each file in files that is there already, by its path, as read or edit answered it." },
      files: { type: "object", additionalProperties: { type: ["string", "null"] }, description: `Files of a sandbox page that are new or changed, each whole by its path, or null to take it away: { "button.tsx": "export function Button…", "styles.css": "…" }. A page's first file makes it a sandbox page. At most ${PROJECT.files} files of ${MAX.text} characters, ${PROJECT.chars} in all. They import each other by path ("./button"), and react, react-dom, @ui-sdk/react/<part>, @hugeicons/react and @hugeicons/core-free-icons.` },
    },
    additionalProperties: false,
  },
};
