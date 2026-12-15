// Google Calendar Connector: a person's Google sign-in (Calendar, read-only), and the service app that serves it to the
// apps its manifest lists (did:web:appos.assistant-ui.workers.dev:apps:gcal). A static bundle with one LiveWorker
// (backend/index.ts), signed into its feed by scripts/app-publish.mjs. Its developer site, the sign-in popup and the
// OAuth callback, is appOS's own: workers/dashboard/connector-pages.ts.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10056, { backend: "backend/index.ts" });
