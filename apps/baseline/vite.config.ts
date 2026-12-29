// Baseline: notes in one file, live for everyone on it and for their agents
// (did:web:alto-os.com:apps:baseline). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10064, { backend: "backend" });
