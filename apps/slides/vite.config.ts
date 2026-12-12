// Slides: slide decks in Markdown, one per file, live for everyone on it and for their agents
// (did:web:appos.assistant-ui.workers.dev:apps:slides). A static bundle with one LiveWorker (backend/, a package
// aui-build builds), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "slides", 10062, { backend: "backend" });
