// Sheets: spreadsheets, one per file, live for everyone on it and for their agents
// (did:web:appos.assistant-ui.workers.dev:apps:sheets). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10088, { backend: "backend" });
