# Riff

`apps/riff` is Riff (live conversation map) as an appOS app: each recording
is a file, kept in its LiveWorker on the person's host (`backend/index.ts`,
appos.actors.Recording: each transcript line, run and the map as its own item, a save sending only what changed,
refused once another device or editor saved since the page read it, and the page then shows that newer copy with the
lines it heard since added; a save that fails shows, and one that may still go through is tried again; the words
to listen for), Riff's
engine runs in the page, AI and voice come from the shell. Signed out, a
recording lives on this device in the page's IndexedDB, only a cache (Safari
wipes it at every quit, so appOS keeps a copy too, `appos.keep`), and moves to the person's host the next time it opens
signed in. It builds with `apps/static-app.vite.ts` and `pnpm app publish riff`
signs a release (its did:key, `~/.config/appos/keys/appos-riff.pem`) and
uploads it to the App Store, like the other store apps. Store installs update
from `https://appos.assistant-ui.workers.dev/apps/riff/updates.json` (members
only; the dashboard fetches its own origin's feeds with the sign-in). Riff
needs the person's own Anthropic key in Settings → AI & voice.

A recording's file keeps items (`src/engine/file-state.ts`), each a JSON
text: `line:<i>`, transcript line i (a `Segment`: `{ id, start, end,
speaker?, text }`, in seconds from the start); `run:<id>`, one agent run
(`AgentRun`); and `head`, the rest of `SessionState` (`shared/protocol.ts`),
whose `subjectsText` is the map: the subjects file, as `SubjectsFileSchema`
there describes it.

Agents read a recording through the file's MCP server, at its address +
`/mcp`: `get_map` (the subjects file, parsed, with the revision and the
number of lines) and `get_transcript { from?, to? }` (lines from `from` up
to `to`, a page at a time). It has no write tools: a write would move the
revision under an open page, whose next save is then refused. The app's DID
is a did:key, so the CLI needs a name for it: `appos attach <the file's link>
--as riff`, then `appos riff get_map`.

Riff opened at `/embed` (the boot's `path`) shows one finished conversation,
read-only, that its parent page sends: it posts `{ type: "riff:embed-ready" }`
to the parent's origin, takes `{ type: "riff:embed", title, segments,
subjectsText, speakerName? }` from that window only, and answers one it can't
read with `riff:embed-failed`. It stores nothing and asks the shell nothing.
nomOS's Calls page uses it (`apps/riff/src/lib/embed.ts`).
