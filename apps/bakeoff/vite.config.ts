// Bakeoff: coding agents run on prompts, each in a fresh repository, and what each built
// (did:web:appos.assistant-ui.workers.dev:apps:bakeoff). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10061, { backend: "backend" });
