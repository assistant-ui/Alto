// Files: the appOS app that lists every app's files, by host
// (did:web:appos.assistant-ui.workers.dev:apps:files). A static bundle,
// signed and published with `pnpm app publish files` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "files", 10067);
