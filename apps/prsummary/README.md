# PR Summaries

`apps/prsummary` is pr-summary (github.com/assistant-ui/pr-summary) as an
App Store app: paste a PR link, Claude explores the PR with bash and writes
one scannable page, drawn with pr-summary's review blocks. It all runs in
the app's frame: the PR comes from GitHub through Alto's GitHub service
(`alto.github.fetch`), which the person connects in Alto; with none connected
the page offers Connect GitHub. The app holds no token. The summaries are kept
in the person's PR Summaries file on their host (`backend/index.ts`,
alto.actors.Summaries); signed out, they stay in the browser. What older
builds kept in the browser moves into the file the first time it opens signed in. just-bash holds the PR's files in
memory. Claude runs through Alto's AI capability, on the person's own
Anthropic key and within the app's spend limit. `vendor/` is pr-summary's core and review block
views: copied at c9f59e2, with its sanitizer from 6972a26 (pr-summary #6), and changed here since pr-summary was archived. Its DID is
did:web:alto-os.com:apps:prsummary (a did:key until Dec 24, 2026), and only members see it and its feed
(`https://alto-os.com/apps/prsummary/feed.json`), signed in. Release: `pnpm app publish prsummary` has Mint sign it
with the key it holds for the app and uploads it to the App Store.

For a hosted file, PR Summaries checks for changes from other devices
when you return to the tab or focus the window.

Each summary is kept as a `Saved` (`shared/saved.ts`):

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
