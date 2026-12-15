// Tracelake: coding agents' sessions, kept raw and read as ATIF trajectories
// (did:web:appos.assistant-ui.workers.dev:apps:tracelake). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs. The tracelake CLI (cli/) imports into it.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10059, { backend: "backend" });
