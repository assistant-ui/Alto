// PR Summaries: one-page summaries of GitHub pull requests (pr-summary, github.com/assistant-ui/pr-summary) as an
// appOS app. Everything runs in the app's frame: the PR comes from GitHub through appOS's GitHub service (or a pasted token), Claude comes
// from appOS's AI capability (their own key), and summaries stay in this app's storage. A store-only app
// (dashboard/store.ts), so its DID is a did:key and its feed is on appOS's page address, which members fetch signed in.
// vendor/ is pr-summary's core (src/: the PR's files, the prompt, the page checks, review blocks) and its review block
// views (web/src/), copied unchanged at c9f59e2 in pr-summary's own layout so their imports hold; only
// vendor/web/src/lib/utils.ts is this app's. Copy them over again to update.
// Signed and published with `pnpm app publish prsummary` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "prsummary", 10063);
