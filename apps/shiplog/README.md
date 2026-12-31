# Shiplog

`apps/shiplog` lists a GitHub repository's commits, assistant-ui/alto for now, as GitHub's commit list does: a
timeline with a dot per commit, grouped by day, the subject over who made it and how long ago. Newest or oldest first,
everyone's or one person's. The history is indexed in the person's home file (`backend/index.ts`, alto.actors.Shiplog:
one SQL row per commit), so the page opens on it at once. On open it asks GitHub, through Alto's GitHub service
(`alto.github.fetch`, the person's own GitHub, connected once in Alto Settings), only for what's new since the last
head it saw (compare, which also brings the commits of branches merged since), and backfills older history page by
page until the first commit (`shared/sync.ts`). If GitHub can't compare the heads because the old one is gone
or they share no history, the first page from the new head replaces the repository's index and backfill starts
again. If reading that page fails, the old index stays. Its DID is did:web:alto-os.com:apps:shiplog (its document
is `workers/dashboard/public/apps/shiplog/did.json`). Release: `pnpm app publish shiplog` (Mint signs it).
