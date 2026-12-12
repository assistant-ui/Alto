# Riff

`apps/riff` is Riff (live conversation map) as an appOS app: each recording
is a local file, Riff's server engine runs in the page, AI and voice come
from the shell. `pnpm app publish riff` signs a dev build (did:key,
`~/.config/appos/keys/riff.pem`) into `~/.appos/docs-feed/riff`, which the
local feed server (`pnpm feed:serve`) serves on the tailnet. Install link:
`https://appos.assistant-ui.workers.dev/?install=https://mac-mini.taile68139.ts.net:10061/riff/riff.swbn`.
`pnpm app publish riff --release` signs a release and uploads it to the App
Store. Store installs update from
`https://appos.assistant-ui.workers.dev/apps/riff/updates.json` (members
only; the dashboard fetches its own origin's feeds with the sign-in). Riff
needs the person's own Anthropic key in Settings → AI & voice.

Riff opened at `/embed` (the boot's `path`) shows one finished conversation,
read-only, that its parent page sends: it posts `{ type: "riff:embed-ready" }`
to the parent's origin, takes `{ type: "riff:embed", title, segments,
subjectsText, speakerName? }` from that window only, and answers one it can't
read with `riff:embed-failed`. It stores nothing and asks the shell nothing.
nomOS's Calls page uses it (`apps/riff/src/lib/embed.ts`).
