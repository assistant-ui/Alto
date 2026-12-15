// Brain Dump: say or type everything on your mind in one file, then have AI turn it into stickies, a few bullets, a
// write-up or an evaluation (did:web:appos.assistant-ui.workers.dev:apps:braindump). A static bundle with one
// LiveWorker (backend/, a package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10056, { backend: "backend" });
