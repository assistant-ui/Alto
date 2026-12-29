// Stickies: notes in one file, live for everyone on it and for their agents
// (did:web:alto-os.com:apps:stickies). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10051, { backend: "backend" });
