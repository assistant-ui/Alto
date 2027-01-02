# Pages

`apps/pages` (did:web:alto-os.com:apps:pages, DID document
`workers/dashboard/public/apps/pages/did.json`) is a page of writing per file: a
title, an icon and a cover if it has them, and blocks in an order (paragraphs,
headings, lists, to-dos, quotes, callouts, code, math, tables, sandboxes,
boxes of HTML and dividers). The page lives in the file's LiveWorker (`backend/src`,
alto.actors.Pages), a row per block in its SQLite, and is live for everyone on
it through Statewire. Two people's words stay, in one block too, and where
both changed the same words both versions stand, one below the other
(`alto-ui/lay-blocks`). A move names the block’s last confirmed move and any moves still on their way from this page. Where somebody moved it since or changed the same setting, the file keeps the first change it received and makes the rest of the edit. An agent's edit replaces the block. The editor is Lexical (`src/editor.ts`); a
block's words are inline Markdown (`shared/doc.ts` says how).

- **Color menu.** In a contrast theme, the swatches keep their colors.
  A ring in the system text color marks the selected background for text
  or a callout. A thicker ring in the system highlight color shows keyboard focus.
- **Line breaks.** In paragraphs, headings, list items, quotes, callouts and
  table cells, Pages reads and saves each CR, CRLF or LF as one line break
  (`\n`), even on older pages. Code blocks and sandbox files keep their
  original line endings. When you import Markdown or paste plain text,
  Unicode line and paragraph separators (U+2028 and U+2029) in headings
  and list items stay in the text of the same block.
- **Pasted text.** Pages ignores one leading byte order mark (`U+FEFF`) when
  you paste plain text or Markdown, including a single line for a picture
  or file. It keeps later marks and all marks pasted into a code block.
- **Markdown paragraphs.** When you copy or download Markdown, Pages escapes
  markers at the start of a paragraph. For example, `1. FC Köln`
  becomes `1\. FC Köln`. Pages also writes `--- | ---`
  as `\--- | ---` so a line like `Name | Age` above it stays text.
  Import and multiline plain-text paste remove the escape and keep each
  nonblank Markdown line as a separate paragraph. A dotted date keeps that
  escape too (`2026\. 12. 29.`), also in a bulleted item, quote or callout,
  where other Markdown readers would take it for a numbered list. A plain
  copy (Cmd+C) leaves it as written.
- **Markdown bold and italics.** Import and multiline plain-text paste read
  `_italic_` and `__bold__` too, by CommonMark's rule: in `snake_case`, a web
  address or a path like `src/__tests__/a.ts` the underscores stay, as do four
  or more in a row. On the page itself, also in what agents write there, an
  underscore is always a letter. When you copy or download Markdown, Pages
  writes `\_` for one that would mark words elsewhere.
- **Markdown pictures.** Import and multiline plain-text paste read
  `![A cat](https://example.com/cat.png)` as a link to the picture, with "A cat"
  as its words, or its address where it has none. Pages shows no picture from
  another site. In a link's words, as in `[![build](…)](…)`, its words lead
  where the link does. One with an address like `images/cat.png` stays as it is
  written. When you copy or download Markdown, Pages writes a `!` right before
  a link as `\!`.
- **Markdown reference links.** Import and multiline plain-text paste read
  `[Reuters][1]`, `[Reuters][]` and `[Reuters]` as links where a line of its
  own says where they lead, as in `[1]: https://example.com "Title"`. That
  line is left out once a link has its address. It stays where no link does,
  where a table's cell has the reference (a cell holds plain words) and where
  its address is one like `docs/a.md`. A reference with no such line stays as
  it is written, and so do footnotes (`[^1]`). A number alone keeps its
  brackets, and `[1][2]` is two links. When you copy or download Markdown,
  Pages writes a paragraph like `[1]: https://example.com` as
  `\[1]: https://example.com`.
- **Markdown line breaks.** Import and multiline plain-text paste read
  `Line one<br>Line two` as one block on two lines, and a paragraph of `<br>`
  alone as an empty one. Pages leaves out breaks at either end of a block,
  even inside bold or a link. When you copy or download Markdown, Pages
  writes a break inside a paragraph as `<br>` and a literal tag as `\<br>`.
  A plain copy (Cmd+C) keeps the two lines, so other apps show no tag.
  The tag stays literal in inline code and beside other HTML, as in
  `<p>One<br>Two</p>`. Paragraphs with other HTML keep separate Markdown lines.
- **Markdown dividers.** Import and multiline plain-text paste read `- - -`,
  `* * *` and `_ _ _` as dividers, with or without spaces or tabs between
  the marks. When you copy or download Markdown, Pages writes a paragraph
  containing `- - -` as `\- - -` and a bullet containing `- -` as `- \- -`.
- **Markdown headings.** A heading can have up to three spaces before the
  opening hashes. With four or more spaces or a tab, the line stays a
  paragraph. Pages writes a line break inside a heading as `<br>`.
  Import and multiline plain-text paste read `# Team<br>- Preview` as one
  heading on two lines. `<br/>`, `<br />` and `<BR>` work too. Escape a
  literal tag with a backslash, as in `\<br/>`. In inline code and link
  addresses, the tags already stay text. Pages reads `## Report ##` as
  `Report` and keeps the hash in `C#`. To keep the closing hashes, write
  `## Report \##`. Pages does this when you copy or download Markdown.
- **Escaped `#`, `>` and `|`.** Other apps, Riff among them, put a backslash
  before these in the middle of a line too. Import and multiline plain-text paste
  remove it. Code and math blocks keep it. LaTeX inside a sentence loses it, as
  it does before `_` and `*`.
- **Escaped numbers.** Import and multiline plain-text paste read
  `1986\. A year` as `1986. A year` and `2026\. 12. 29.` as `2026. 12. 29.`.
  This works at the start of a paragraph, heading, list item or to-do, and
  on each line of a quote or callout, including after `[!NOTE]`. To keep a
  literal backslash, write `1986\\. A year`. Pages does this for you when
  you copy or download Markdown.
- **Markdown lists and quotes.** When you copy or download Markdown, Pages
  indents each extra line of a list's item to stand under its text: two spaces
  after `- `, three after `1. `. Import and paste keep those lines in the same
  item. A new list marker starts another item, even when nested. A blank line
  ends the item. A code fence or math block ends it only if it closes.
  Pages adds a backslash before a blank line, list marker, divider, table
  rule, code fence or equation that belongs to the item's text.
  To keep a literal backslash, Pages writes `\1. Draft` as `\\1. Draft`,
  `\---` as `\\---`, `\---|---` as `\\---|---` and `\$$x$$` as `\\$$x$$`.
  A backslash on a line of its own becomes `\\`.
  A date like `2026. 12. 29.` or `22. 04. 2026`
  stays plain text, even with words or a time after it. Indented under a
  list item, it stays in that item. When a numbered item starts
  with a number and a dot, even after whitespace, Pages escapes the dot
  (`1.  12\. Draft`). Import and paste read this as a numbered item with
  the text `12. Draft`. Spaces after the marker are padding. Unicode line
  and paragraph separators stay in the text.
  On import or multiline plain-text paste, `- [ ]` on a line by
  itself makes an empty to-do. `- [x]` and `- [X]` make checked ones.
  An unchecked box holds one tab or one Unicode space separator, including
  a nonbreaking space copied from rich text. A line break or a second space
  leaves the brackets as text. A marker must be followed by whitespace or
  the end of the line, so `[x]word` and links stay intact.
  If a bullet or numbered item starts with one of these markers,
  Pages escapes the opening bracket (`1. \[x] Draft`) so the item keeps
  its bullet or number on import.
  On import or paste, each line of a quote or callout can have up to three
  spaces before the `>`. Four spaces or a tab before the `>` keep it literal.
  When you copy or download Markdown, Pages starts each quoted line with
  `> ` and escapes a paragraph like `  > q` as `  \> q` so it stays text.
  When you paste one line of plain text, with or without a final line break,
  Pages reads it as a quote only if the opening `>` is followed by a space
  or tab. Comparisons like `>= 3` and `>50%` stay plain text, and a final line
  break adds no extra paragraph. Markdown import and multiline plain-text
  paste still read `>hello` as a quote.
  On import or paste, a quote starting with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`,
  `[!WARNING]` or `[!CAUTION]` becomes a callout, in any letter case. Other
  labels, like `[!DRAFT]`, stay in the quoted text. When you copy or download
  a quote that starts with a literal callout label, Pages escapes the opening
  bracket (`> \[!TIP]`) so the quote keeps its label on import. A link like
  `> [!note](https://github.com/assistant-ui/alto)` keeps both its text and
  its address when you copy, download, import or paste it.
- **List indentation.** Tab indents the selected list rows and Shift+Tab moves
  them back out. If you triple-click a row, only that row moves, even when
  the selection ends at the start of the next row or paragraph. In a code
  block Tab adds two spaces at the caret, or before each selected line, and
  Shift+Tab takes them off.
  In Markdown copies, cuts and downloads, Pages removes
  the indentation shared by each group of consecutive list rows. Copy two
  sibling bullets without their parent and both start at the left edge.
  If the list starts partway in or skips levels, Pages limits the gap so
  Markdown readers keep the rows separate and out of code blocks. On import or
  paste, a row two to four spaces farther in than the one it is under, or as
  far as that one's text, is one level deeper; five are two. A direct
  child of a numbered item gets a leading tab, which Pages reads as one level.
  Under a number of three digits or more, spaces follow the tab, up to the
  item's text.
  HTML on the clipboard and in web page downloads keeps each row's exact depth.
- **List numbers.** Importing Markdown, and pasting several lines of it or an
  HTML list, keep the number a numbered list starts at, also where it goes on
  after code or a paragraph (`2. Start it.`). The list's first row holds it as
  `start`, and has none where that is 1. It stays with that row through edits;
  where another row of the list is before it, it doesn't show, and the row
  counts on. A list typed in Pages starts at 1. A typed number begins a row of
  one only if it is 1, or the next number of the numbered list right above:
  `2026. ` stays as typed. Markdown copies and downloads put a blank line
  before a list that starts at another number than 1 under a row, so other
  readers keep them apart.
  On Markdown import or multiline plain-text paste, a numbered list marker
  takes one to nine digits before `.` or `)`, counting leading zeros.
  A line like `1234567890. Account` stays text, even inside a list item.
- **Markdown code blocks.** On import or multiline plain-text paste, three or
  more backticks or tildes (`~~~`) at the start of a line can open a code block
  only if the rest of that line contains none of the same. Four or more tildes
  with nothing after them stay a line. The closing line needs at least as many
  of the sign that opened it. Only spaces and tabs may follow them. Signs four
  or more columns farther in than the opening line stay in the code. A tab
  advances to the next multiple of four columns.
  Each line of the code loses as much indentation as the opening line has, so
  code set in under a list item keeps only its own. A fence can also open on
  the item's own line, as in "1. ```bash": it comes in as the code alone.
  Where it doesn't close before that item ends, the line is words. The item
  ends at its list's next number, or at a line set in less than both its text
  and the code's first line, if that starts a block or follows a blank line.
- **Markdown math.** Inside a math block, Pages writes a line containing only
  `$$` as `\$$` and a literal `\$$` as `\\$$`. Import and plain-text paste
  remove one backslash and keep the spaces around the line.
- **Markdown tables.** When you import or paste plain text, Pages stops before
  changing the page if a table exceeds 200 rows (including the header) or 20
  columns. The alert gives the table's starting line so you can split it and try again.
  The same goes for any block over 20,000 characters, as the page's file counts
  them: a table with the quotes around its cells, a sandbox with all its files.
  When you copy or download Markdown, Pages writes a space or tab at either
  end of a cell as `&#32;` or `&#9;`. Import and plain-text paste trim the
  padding around each cell before restoring those characters. Markdown and
  HTML exports write each line break in a cell (CR, CRLF or LF) as `<br>`.
  A literal `<br>` stays text.
  On import or paste, a line that starts another block (a heading, quote, list
  item, code fence, equation or picture) ends the table even if it contains a
  `|`. A row like `Plan | May` needs no outer bars. To keep
  `# Plan` in the first cell, write `| # Plan | May |`.
  A header needs an unescaped bar, so `a\|b` above `--- | ---` stays a
  paragraph. In the body, `a\|b` makes one cell containing `a|b` if a row
  with an unescaped bar follows in the same table. Otherwise it stays a
  paragraph below the table. In `a\\|b`, the two backslashes stand for one
  literal backslash and the bar separates the cells.
- **Plain-text tables.** In a `.txt` download, tabs separate cells and spaces
  stay as written. Pages quotes cells that contain a tab, line break or double
  quote. For example, `"Yes"` becomes `"""Yes"""`. Pages writes a row with
  just one empty cell as `""` so Sheets keeps it even at the end of the table.
  Settings counts five characters in `"Yes"`.
- **HTML grids.** The file keeps one id per box beside the grid text. Moving
  or editing a box keeps its id, and duplicating it makes a new one. If one
  person deletes a box while another writes in it, the edited box stays.
  In Markdown, adjacent `html grid` fences form columns in one
  row. One blank line starts a new row. Two or more start a new grid.
  If the name after `html grid` exceeds 80 UTF-16 code units,
  Pages stops the Markdown import or plain-text paste and shows which line
  to edit. An emoji can count as more than one unit.
- **Pages panel.** When you return to the window or tab, the open panel
  picks up pages renamed, added or deleted elsewhere. It also shows
  the latest icon, pin and parent, even if a page changed twice in one
  minute or its host doesn't record when it changed. New pages appear
  last under their parent. Reopening the panel sorts by recency and
  checks each page's parent again, even if the previous check is
  still running.
  If a page answered before, you can still use **More** while the panel
  checks for changes. The panel waits until you close the menu to
  reorder the rows. **Move under** waits to offer the page as a parent
  until its place is known. On a phone, the panel and the open menu
  keep their height so a new or restored page doesn't move a choice
  under your finger. Scroll in **Move under** to reach new choices.
  A tap on a page opens it by its latest name. If the page was
  deleted during the tap, nothing opens.
- **Subpages and links.** A page can be inside another (its `parent`), and a
  link can go to another of the person's pages (`page:<file id>`).
  If new pages arrive while **Link to a page** or the title menu's
  **Pages** submenu is open, the rows stay in place. So do
  **Add subpage** and **New page**. Scroll to the end to reach the new pages.
  Markdown links can have balanced parentheses in the address, as in
  `[About](https://example.org/wiki/Foo_(bar))`. Pages writes them as `%28` and
  `%29`, which every version of it reads.
  For links and pictures, import and multiline plain-text paste ignore spaces
  and tabs before the address and leave out a title after it, as in
  `[About]( https://example.org "About us")` and `![A cat]( https://example.org/cat.png)`.
  Put either address in angle brackets to keep spaces, tabs or an unpaired parenthesis,
  as in `[About](<https://example.org/a)b> "About us")`.
  A backslash escapes ASCII punctuation in either address. For example,
  `![A cat](https://example.org/cat\)\_small.png)` links to
  `https://example.org/cat%29_small.png`. A backslash before a letter stays as `%5C`.
  Pages reads character references once in link and picture addresses.
  `[Map](https://example.org/?a=1&amp;b=2)` links to `https://example.org/?a=1&b=2`.
  To keep a literal `&amp;`, write `\&amp;`. Pages does this when you copy or
  download Markdown.
- **"@"** opens a menu of who the page is shared with, a few days, and what
  the person can link to: their pages, and their files in other apps, their apps
  and their conversations in Chat, by name (`alto.files.links()`, which Alto asks
  the person about the first time they open one of those tabs). A person tagged is a link too
  (`person:<their id in this app>`). Nobody is told that they were tagged. So is a
  day (`date:2026-12-26`): a press on it opens a calendar to change it.
  If the day doesn't exist, Pages leaves the Markdown as plain text, as in
  `[Due](date:2026-02-29)`.
- **Pictures, videos, sounds and files** are media blocks (`src/media.tsx`), put
  there from the "/" menu, pasted, or let go over the page. The block says what
  its file is; the bytes are the page's own (`backend/src/media.ts`), at most
  100 MB each, uploaded and kept in parts of 1 MB. One no block shows any more is
  deleted after a week, so Undo brings it back until then. Duplicate copies them,
  and says which it couldn't. A block copied or cut and pasted into another page
  brings its file along: it is read from the first page as the person, uploaded to
  this one under an id of its own, and the block says how that goes, or why it
  didn't. Any site can write a clipboard, so the page a file is read from is only
  ever taken from a note on this device, the person's own (`alto-ui/own-kept`), of
  which page and which files were copied; the copy has that note's id. Only a
  paste, and Try again on its block, read the first page: the files in that note,
  for an hour, while the person may edit this page. They come three at a time,
  each once per paste however many blocks show it, and none while no block does.
  Duplicate takes a file that was brought so once it is in this page's own.
  Without a note the block comes alone, and Pages says that the file stays in the
  other page.
- **Comments** are beside the page, not in it (`src/comments.tsx`): about some
  words, which stay marked, or a whole block, in threads with replies and
  reactions. A comment's words may run over a line break and over several blocks.
  Edits to a comment merge. If both versions won't fit, the page offers the refused words to copy.
  A thread stays if someone replied or edited its comments while Delete was open.
  Comments follow their words when you split or join paragraphs, including through Undo and Redo.
- **Sandbox.** A sandbox block is a small web app in files. It is code the app
  doesn't trust, so it is drawn in a sandboxed frame inside `frame.html`
  (which says why there are two), with no script until the person presses Run.
  With an `App.tsx` it is a React app: `apps/shared/sandbox/react.ts` compiles its files in the
  page, and `apps/shared/sandbox/packages.ts` serves the frame and the packages they may import.
  When you import Markdown or paste plain text, adjacent code fences labeled
  with paths like `js sandbox src/main.js` form one sandbox. If a path is invalid
  or repeated, or the group has more than 24 files, Pages shows the line number
  and leaves the page unchanged. A fence with no path is one `index.html`. A
  fence whose title says more than a language, `sandbox` and a path is plain code.
- **Sandbox pages.** A page with files of its own (`Page.files`) is a sandbox
  page: its Code tab shows them, and each example block (`src/example.tsx`) is
  one of their components, live. A design system written as a document.
- **One name.** The page's title and its file's name are the same, whichever the
  person changes (`src/named.ts`). The file keeps how the two last were, so every
  device tells a rename from a name another page gave it. Were both changed,
  each stays until one changes again.
- **Skills.** A page can be a skill (`Page.skill`): how to do something, written
  down for agents. It says so under its title, with the name agents call it by
  and when to use it, agents that read the page are told, and it downloads as a
  `SKILL.md`. An agent follows it only when its person asks for it: anyone who
  edits the page can write one. The Make an Alto app template is one.
  Import reads a `SKILL.md` back as a skill if its top has just a one-line name
  and description. With more there, all of it stays in the page's words.
- **Ask Alto.** Where Alto's assistant works in the file, the eyes in the corner,
  "Ask AI" over a selection and "Ask Alto" in the "/" menu open it beside the page.
  Elsewhere only the eyes are there, and open the assistant the person picked, or the way to sign in. Anyone can download earlier chats with Pages
  from the menu under the page's title while this browser still has them, including unsent words.
  Alto can read the page and, for editors, change it (`src/offer.ts`).
  It asks before removing a block or much of the writing. Undo takes back one
  answer at a time, newest first. Accept keeps all marked changes (`src/flagged.tsx`).
  An edit that plainly shows a picture or anything else from another site is
  refused. Nothing on a page reaches one by itself before a person presses Run.
  After that, code it wrote can do what any code there can, other sites too. What is
  selected comes with its reading of the page. Beside its tools Pages says only
  that something is selected, or that the person took back a change of its, and
  only Alto's assistant hears that. `alto.setSelection` would tell the pages it
  shows of other apps too.
- **Find.** The bar's search button opens out to a field (`src/find.tsx`) that goes
  through the words as they are drawn, and marks them where they stand.
  Find ignores case and keeps accents distinct. It finds `Café` whether
  `é` is stored as one character or as `e` with a separate accent. A
  match can span changes in formatting but stops at a hard line break. Part
  of a word is found in any script: only after a Latin, Greek or Cyrillic
  letter does a match not end just before a separate accent. In
  tables and HTML grids, Find searches each field separately and scrolls to
  the one that matches. Find stays on the same match when earlier matches
  come or go, even in the same block. If the match disappears, Find keeps
  the same result number or moves to the last result. If you cut the match
  from a block, undoing the cut brings Find back to it. When somebody else
  cuts one of two copies from a block, or you do in a table's or grid's
  field, the text left may not show which: Find can take the other for it.
- **Settings.** How a page is set (`Page.look`: its font, spacing, background,
  numbered headings, a title in the middle) is the file's, the same for everyone
  on it. How a person likes pages (`src/prefs.ts`) is theirs, on their device.

Agents reach a file through its MCP server, at the file's address + `/mcp`
(`backend/src/host.ts`, `shared/tools.ts`): `read` answers the page and
its comments, `edit` changes it by block id, `comment` adds a comment or an
answer, and `resolve_comment` settles a thread. `changed` is raised when the
page or its comments change, once a second at most while people type.

Run it with `pnpm app:stub pages`. Release: `pnpm app publish pages` has Mint
sign the next build and uploads it to the App Store.

## Limits of late edits

If you save one comment twice without a connection and somebody else edits the same comment before yours arrive, the
words you changed both times can stand in it twice. None are lost.

## Where a paste goes

Whatever is pasted or dropped becomes blocks first: a copy of whole blocks made in Pages, Markdown, a picture's line,
rich text from elsewhere, words selected in a page and dragged or copied. One function then puts them into the page's
blocks (`#putIn` in `src/editor.ts`), at the place the paste's own command names, and Lexical draws what the blocks
say, as it does for an agent's edit. What the place selects is replaced. The block there is cut at the place into two
of its kind, and an empty half is left out. A block's id, which comments name, stays with its words. The block with
the words before the place keeps its id. The words after it keep their own where they stay a block by themselves.
If you paste at the start of a block with nothing selected, its words keep their id even when they join the last
pasted line. There, comments move with the original words, even if that line repeats them. Undo and Redo move the marks
with them too. A block left with no words gives its id to the first block that takes its place. Rich text that
holds no words and no block puts nothing in, and what is selected stays. A picture in rich text
goes in, as a block, where its bytes are in the text itself (a `data:` address in base64 of a PNG, JPEG, GIF or WebP).
Pages takes no other picture into its files, and says how many were left out.
Words in `<del>`, `<s>` or `<strike>` are struck. An item of a bulleted list that starts with a checkbox
is a to-do, with its tick, and the items beside it stay bullets. A numbered list stays numbered, without them.
Word and Outlook copy a list's row as a paragraph with its dot or number in it, and Pages makes it a row of a list.
A `<br>` right before a block only ends its line. By itself between two blocks it is an empty line. The one Chrome adds
to a copy of a whole paragraph is left out.

Several lines, or a block such as a picture, a table or a heading, pasted in the middle of a block's words give the
words after them another id. A comment on those words stays with the words before the place, and its own are no longer
marked. Undo brings the mark back.

| The place is in | One piece of words | Several lines of words | List rows | Other blocks (table, rule, picture, heading, code, …) |
|---|---|---|---|---|
| A line of text, a heading, a quote, a callout | into its words | the first goes on in the block, after its words before the place (also at its start, and in an empty one, which so stays what it is), the words after the place go on after the last, the rest are lines between | between the halves, with their kind, levels and ticks | between the halves, each the block it was |
| A list row, at the edge or set in | into its words | a row each, of its kind, at its level | rows from its level on, as deep as they were under each other, with their own kind and ticks | between the halves; lines of words among them stay lines; the rows after them are drawn as any list that follows a block |
| Code, math | as plain text | as plain text | as their text | as their text |
| A cell of a table or grid | the cell's own field takes it as text | the same | the same | the same |

A table pasted from a spreadsheet or web page as HTML is one table block. Empty cells stay empty, and a merged
cell's words go in its top left cell. A caption is a line above the table. Line breaks and paragraphs in a cell
start new lines. Pages reads a one-column table or one with a heading, list, picture or another table in a cell as
page layout. If a table exceeds 200 rows, 20 columns or 20,000 characters (with the JSON it is kept as), all that is
pasted or dropped goes in as its plain text, where such a table in Markdown is only its lines, or is refused where it
has none. The pictures beside it are left out then, and Pages says how many. A cell holds plain words: bold and links in it are lost.

After a block that holds no caret (a table, a rule, a picture), the caret is at the start of the words that follow,
or on a new empty line where none do. One line of plain text is typed in as it is, and an address alone is a link.
Several lines that a phone's keyboard, dictation or an extension puts in as if they were typed are pasted as plain text.
When you drop plain text from another window, code and math blocks take it all at once, keeping empty lines.
In ordinary text, Pages types it in line by line without importing it as Markdown. A quote or a callout pasted with a
list or another block inside it is taken apart as a list row is: the block stands after the words before it.

Before a change is drawn, the page compares what is drawn, in its order, with the rows it reads (`#check`), and refuses
a change where they differ. No paste or drop in the table comes to that.
