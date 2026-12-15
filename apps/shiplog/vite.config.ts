// Shiplog: a GitHub repository's commits (assistant-ui/appOS for now), sorted and narrowed to one person
// (did:web:appos.assistant-ui.workers.dev:apps:shiplog). A static page: GitHub comes through appOS's GitHub service,
// and nothing is kept. Signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10053);
