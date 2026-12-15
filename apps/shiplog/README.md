# Shiplog

`apps/shiplog` lists a GitHub repository's commits, assistant-ui/appOS for now: newest or oldest first, everyone's or
one person's. One page and no backend: the commits come from GitHub through appOS's GitHub service
(`appos.github.fetch`, the person's own GitHub, connected once in appOS Settings), and nothing is kept. It reads the
newest 500 on open, and Older commits reads 500 more. The sort and the person filter are `src/commits.ts`
(`node --test apps/shiplog/test/*.test.ts`). Its DID is did:web:appos.assistant-ui.workers.dev:apps:shiplog (its
document is `workers/dashboard/public/apps/shiplog/did.json`). Release: `pnpm app publish shiplog` (key
`~/.config/appos/keys/appos-shiplog.pem`, nomOS secret `APPOS_SHIPLOG_KEY`).
