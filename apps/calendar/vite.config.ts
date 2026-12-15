// Calendar: your Google Calendar, read-only (did:web:appos.assistant-ui.workers.dev:apps:calendar). A static bundle with
// one LiveWorker (backend/, a package) that reads the person's events through its publisher's Google OAuth client or
// their own, as Mail reads Gmail; signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10055, { backend: "backend" });
