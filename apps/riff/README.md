# Riff

`apps/riff` is Riff (live conversation map) as an appOS app: each recording
is a local file, Riff's engine runs in the page, AI and voice come from the
shell. It builds with `apps/static-app.vite.ts` and `pnpm app publish riff`
signs a release (its did:key, `~/.config/appos/keys/appos-riff.pem`) and
uploads it to the App Store, like the other store apps. Store installs update
from `https://appos.assistant-ui.workers.dev/apps/riff/updates.json` (members
only; the dashboard fetches its own origin's feeds with the sign-in). Riff
needs the person's own Anthropic key in Settings → AI & voice.

Riff opened at `/embed` (the boot's `path`) shows one finished conversation,
read-only, that its parent page sends: it posts `{ type: "riff:embed-ready" }`
to the parent's origin, takes `{ type: "riff:embed", title, segments,
subjectsText, speakerName? }` from that window only, and answers one it can't
read with `riff:embed-failed`. It stores nothing and asks the shell nothing.
nomOS's Calls page uses it (`apps/riff/src/lib/embed.ts`).
