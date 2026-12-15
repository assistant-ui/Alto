# Shiplog

`apps/shiplog` lists a GitHub repository's commits, assistant-ui/appOS for now, as GitHub's commit list does: a
timeline with a dot per commit, grouped by day, the subject over who made it and how long ago. Newest or oldest first,
everyone's or one person's. The history is indexed in the person's home file (`backend/index.ts`, appos.actors.Shiplog:
one SQL row per commit), so the page opens on it at once. On open it asks GitHub, through appOS's GitHub service
(`appos.github.fetch`, the person's own GitHub, connected once in appOS Settings), only for what's new since the last
head it saw (compare, which also brings the commits of branches merged since), and backfills older history page by
page until the first commit (`src/sync.ts`). The sort, the person filter and the sync are tested in
`node --test apps/shiplog/test/*.test.ts`. Its DID is did:web:appos.assistant-ui.workers.dev:apps:shiplog (its document
is `workers/dashboard/public/apps/shiplog/did.json`). Release: `pnpm app publish shiplog` (key
`~/.config/appos/keys/appos-shiplog.pem`, nomOS secret `APPOS_SHIPLOG_KEY`).
