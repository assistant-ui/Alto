# Slides

`apps/slides` (did:web:alto-os.com:apps:slides) is slide decks in Markdown, one deck per file, live
for everyone on the file and for their agents. A line of `---` with a blank line before it starts the next slide, as in
Marp and reveal.js; without the blank line it is a setext heading, as in any Markdown, inside a fenced code block it
is code, and inside an HTML comment that starts a line and closes at a line's end it is
part of the comment. Settings at the top, as Marp has them (`marp: true` between two `---`), stay in the deck but aren't
a slide, and change nothing. An h1 (`# Title` or `Title` over `===`) with up to two short lines of plain text makes a centered title slide.
`1.2 million users` and `| Q4 report` both count as subtitles. A table, a numbered list (`1. First`), a footnote
or an image in the heading or subtitle keeps the slide left-aligned.

- **The page** (`src/main.tsx`) marks a thumbnail "Too long" if its content is too wide or too tall. Edit shows the Markdown
  beside the slide the caret is in; Present, one slide filling the frame (arrows, Space, Page Up and Down, Home, End,
  Escape; a tap on the left third goes back, and a drag selects text without turning the slide), asking the browser to
  keep the screen on. While somebody types a code block that takes in later slides, Present keeps the deck as it was.
  It updates when they close the block, even if a slide break stays inside. A fence already in one of those slides
  doesn't count. If someone deletes the slide you're presenting, Present shows the next slide
  or, if there isn't one, the last slide left. Slides are alto-ui's Markdown,
  sized to the slide's width (`cqw`), so a thumbnail and the full frame show the same slide. HTML comments
  (`<!-- … -->`) outside code are left out of drawn slides and titles and kept in the deck's text. Thumbnail labels,
  screen reader announcements in Present and the titles agents get from `read` use the first heading with visible text.
  If `# <!-- note -->` comes before `## Results`, the title is “Results”.
  They keep a link’s label even when the length limit falls inside its address or quoted title.
  They read `Caf&eacute;` as Café. In code spans, punctuation, character references and short examples
  like `(data:image/png;base64,abc)` stay literal.
  Tab moves between thumbnails. Press Enter to present a slide and use its links. When you return to the deck,
  focus moves to the thumbnail of the slide you were showing.
- **The file** (`backend/`): the deck is one Markdown text in the LiveWorker's SQLite, with a revision that goes up on
  every change. `shared/deck.ts` splits it into slides for both sides. It is kept with LF line breaks, whatever a
  tool wrote. Slides ignores one leading byte order mark (`U+FEFF`) when reading and displaying the deck, but keeps
  it in the source. Choosing the first slide in the editor puts the cursor after the mark, so typing leaves it
  at the start of the file. Agents use its MCP tools: `read`, `write`
  (the whole deck, only over the revision they read), `add_slide` (by number, 1 first), `set_slide` and `remove_slide` (by
  number and the slide's own `rev` from `read`, so never another slide than the one they read), and `wait_for_events` for `changed`.

A single-slide command refuses an edit that would change other slides. `open-fence` means a code block needs
a closing fence. Only spaces and tabs may follow it on the same line. A nonbreaking space there keeps the block open.
For `slide-mismatch`, check the slide breaks or edit the deck as a whole.

Limits: the page merges each change it hears into what the person is typing, and saves the whole deck over the
revision it merged; the LiveWorker refuses a stale one, and the page merges the newer deck and saves again. So an
agent's change to another part of the deck stays; where both change the same line at once, both lines stay, the person's
below. Only where that would make other slides (a break in one of them) the person's typing wins, and the page offers the other version back.
In Edit, the line you're typing on stays in place when someone changes text above and below it.
If you've scrolled away from the caret, the first line in view stays in place instead.
If someone deletes the line you're composing on, Slides may put it at the end of the deck. You keep typing on
that line even if someone adds more text below it.
If someone deletes the slide your caret is in, the page says so and takes no typing until you pick a place.
Agents' changes keep the deck from before their latest run (`read`'s `before_agents`), and the page offers to restore
it while they are the newest.
Present fills the app's frame, not the screen: Alto doesn't delegate `fullscreen` to app frames. No speaker notes or
themes yet.

In the App Store. Release: `pnpm app publish slides` has Mint sign it and uploads it.
See it with no shell: `pnpm app:stub slides`.
