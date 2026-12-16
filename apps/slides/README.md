# Slides

`apps/slides` (did:web:appos.assistant-ui.workers.dev:apps:slides) is slide decks in Markdown, one deck per file, live
for everyone on the file and for their agents. A line of `---` with a blank line before it starts the next slide, as in
Marp and reveal.js; without the blank line it is a setext heading, as in any Markdown, and inside a fenced code block it
is code. A slide whose only lines are an h1 and up to two short lines is a title slide, centered.

- **The page** (`src/main.tsx`): every slide small, with a "Too long" mark on one that doesn't fit; Edit, the Markdown
  beside the slide the caret is in; Present, one slide filling the frame (arrows, Space, Page Up and Down, Home, End,
  Escape; a tap on the left third goes back), asking the browser to keep the screen on. Slides are appos-ui's Markdown,
  sized to the slide's width (`cqw`), so a thumbnail and the full frame show the same slide.
- **The file** (`backend/`): the deck is one Markdown text in the LiveWorker's SQLite, with a revision that goes up on
  every change. `backend/src/deck.ts` splits it into slides for both sides. Agents use its MCP tools: `read`, `write`
  (the whole deck; with `rev`, only over the revision they read), `set_slide`, `add_slide` and `remove_slide` (by
  number, 1 first), and `wait_for_events` for `changed`. `appos attach <the file's link>`, then `appos slides <tool>`.

Limits: the page merges each change it hears into what the person is typing, and saves the whole deck over the
revision it merged; the LiveWorker refuses a stale one, and the page merges the newer deck and saves again. So an
agent's change to another part of the deck stays; where both change the same part at once, the person's typing wins.
Agents' changes keep the deck from before their latest run (`read`'s `before_agents`), and the page offers to restore
it while they are the newest.
Present fills the app's frame, not the screen: appOS doesn't delegate `fullscreen` to app frames. No speaker notes or
themes yet.

Not in the App Store yet. Release: `pnpm app publish slides` (key `~/.config/appos/keys/appos-slides.pem`), then add it
to `workers/dashboard/public/apps/catalog.json`. See it with no shell: `pnpm app:stub slides`.
