# Markdown

`apps/markdown` (did:web:appos.assistant-ui.workers.dev:apps:markdown, DID
document `workers/dashboard/public/apps/markdown/did.json`) is a Markdown viewer and editor:
each file is one document, titled by its first H1, kept in its LiveWorker
(`backend/index.ts`, appos.actors.Doc) on the person's host. Signed out, a new file
lives on this device, in the app origin's IndexedDB under the live file id;
that storage is only a cache (Safari wipes it at every quit), so appOS
moves the file to the person's host the next time it opens signed in, and
its text goes into it. New makes a file; Import
or a dropped .md fills an empty one, else opens as a new file; Share opens
appOS's Share sheet for a file on a host. For one on this device, Copy link moves it
to the cloud, shared by link, and copies its short link.
Install: `https://appos.assistant-ui.workers.dev/?install=/apps/markdown/markdown.swbn`.
Release: `pnpm app publish markdown` signs the next build with
`~/.config/appos/keys/appos-markdown.pem` (nomOS secret `APPOS_MARKDOWN_KEY`)
and uploads it to the App Store.

Agents reach a file on a host through its MCP server, at the file's address +
`/mcp` (`backend/index.ts`): `read` answers `{ text, rev }`, and `write { text,
rev }` (owner and editors) replaces the whole text only while the document is
still at `rev`, else it is refused as a conflict and the agent reads again.
`appos attach <the file's link>`, then `appos markdown read`.

Live files shared by link, `/f/<id>#k=<key>`, have no owner and need no
account: the link is the capability, and anyone who has it opens the document
and edits it live (`appos.shareFile()`, `appos.liveText()`). The key stays in the fragment, so no server sees it. Old file links,
`/a/<app DID>/<name>#d=<data>`, still open (`appos.launchData()`), but
Markdown no longer makes them.
