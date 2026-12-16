# PR Summaries

`apps/prsummary` is pr-summary (github.com/assistant-ui/pr-summary) as an
App Store app: paste a PR link, Claude explores the PR with bash and writes
one scannable page, drawn with pr-summary's review blocks. It all runs in
the app's frame: the PR comes from GitHub through appOS's GitHub service
(`appos.github.fetch`), with a pasted token only when appOS has no GitHub
connected. The summaries and that token are kept in the person's PR Summaries
file on their host (`backend/index.ts`, appos.actors.Summaries), the token
sealed with the file's vault; signed out, summaries stay in the browser (and
appOS's copy, `appos.keep`, which outlasts a Safari quit) and a token only in
memory. What older builds kept in the browser moves into the file the first
time it opens signed in. just-bash holds the PR's files in
memory, and Claude is appOS's AI capability on their own Anthropic key and
the app's spend limit. `vendor/` is pr-summary's core and review block
views: copied at c9f59e2, with its sanitizer from 6972a26 (pr-summary #6), and changed here since pr-summary was archived. Store-only, so its DID is a did:key and its feed is
on appOS (`https://appos.assistant-ui.workers.dev/apps/prsummary/updates.json`),
which members fetch signed in. Release: `pnpm app publish prsummary` (key
`~/.config/appos/keys/appos-prsummary.pem`, nomOS secret
`APPOS_PRSUMMARY_KEY`) uploads it to the App Store.

Each summary is kept as a `Saved` (`src/saved.ts`):

```ts
{ key, ref, title, url, headSha, markdown, at, read? }
```

`ref` is `owner/repo#123` (the same PR in other capitals is the same
summary), `url` the PR's link, `headSha` the commit it read, `markdown` the
page Claude wrote, `at` when it was written and `read` when that read started
(ms). `key` is `<ref>@<headSha>`.

Agents read them through the file's MCP server, at its address + `/mcp`:
`list_summaries` (every summary, newest first, without `markdown`) and
`get_summary { ref }` (one PR's, whole; `ref` is `owner/repo#123` or the PR's
link). Writing a summary needs the page, which reads the PR and runs Claude.
The app's DID is a did:key, so the CLI needs a name for it: `appos attach
<the file's link> --as prsummary`, then `appos prsummary list_summaries`.
