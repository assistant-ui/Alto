// Mail: your mail, read-only (did:web:appos.assistant-ui.workers.dev:apps:mail). A static bundle with one LiveWorker
// (backend/, a package) that reads the person's Gmail through its publisher's Google OAuth client or their own, signed into
// its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10054, { backend: "backend" });
