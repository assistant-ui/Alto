// Markdown: an appOS app where each file is one Markdown document
// (did:web:appos.assistant-ui.workers.dev:apps:markdown). A static bundle,
// signed and published with `pnpm app publish markdown` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10066, { backend: "backend/index.ts" });
