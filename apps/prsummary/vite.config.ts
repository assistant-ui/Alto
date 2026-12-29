// PR Summaries: one-page summaries of GitHub pull requests (pr-summary, github.com/assistant-ui/pr-summary) as an
// Alto app. Everything runs in the app's frame: the PR comes from GitHub through Alto's GitHub service (or a pasted token), Claude comes
// from Alto's AI capability (their own key), and summaries stay in this app's storage. A store-only app
// (workers/dashboard/store.ts): members fetch its feed signed in.
// vendor/ is pr-summary's core (src/: the PR's files, the prompt, the page checks, review blocks) and its review block
// views (web/src/), in pr-summary's own layout so their imports hold. It began as a copy at c9f59e2; pr-summary is
// archived now, so this copy is the source and is changed here (what only the Worker ran, and the diagram block the
// prompt never asked for, are gone; diagram.css had been edited here before).
// Signed and published with `pnpm app publish prsummary` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10074, { backend: "backend/index.ts" });
