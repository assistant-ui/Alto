# PR Summaries

`apps/prsummary` is pr-summary (github.com/assistant-ui/pr-summary) as an
App Store app: paste a PR link, Claude explores the PR with bash and writes
one scannable page, drawn with pr-summary's review blocks. It all runs in
the app's frame: the PR comes from GitHub with the person's own token (kept
in the app's storage on that device), just-bash holds the PR's files in
memory, and Claude is appOS's AI capability on their own Anthropic key and
the app's spend limit. `vendor/` is pr-summary's core and review block
views, copied unchanged. Store-only, so its DID is a did:key and its feed is
on appOS (`https://appos.assistant-ui.workers.dev/apps/prsummary/updates.json`),
which members fetch signed in. Release: `pnpm app publish prsummary` (key
`~/.config/appos/keys/appos-prsummary.pem`, nomOS secret
`APPOS_PRSUMMARY_KEY`) uploads it to the App Store.
