// Artifacts: a person's library of what their agents made, each artifact a page that runs
// (did:web:alto-os.com:apps:artifacts). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10042, { backend: "backend" });
