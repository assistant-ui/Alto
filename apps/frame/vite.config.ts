// Frame: a design tool on an infinite canvas, one design per file
// (did:web:appos.assistant-ui.workers.dev:apps:frame). A static bundle, signed into its feed by
// scripts/app-publish.mjs (`pnpm app publish frame`).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "frame", 10072);
