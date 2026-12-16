// Mail: your mail, read-only (did:web:appos.assistant-ui.workers.dev:apps:mail). A static bundle with one LiveWorker
// (backend/, a package) that reads the person's Gmail through its publisher's Google OAuth client or their own, signed into
// its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

// An email's CSS and images can't reach out (safe-html.ts), and this stops what its filter misses: no sender learns of
// an open.
const csp = { "style-src": "'self' 'unsafe-inline'", "img-src": "'self' data:", "font-src": "'self' data:", "form-action": "'none'" };

export default staticApp(import.meta.dirname, 10054, { backend: "backend", csp });
