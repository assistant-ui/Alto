// Mail: your mail, read-only (did:web:appos.assistant-ui.workers.dev:apps:mail). A static bundle with one LiveWorker
// (backend/, a package) that reads mail from the host (nomOS) or from the person's own Google OAuth client, signed into
// its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10054, { backend: "backend" });
