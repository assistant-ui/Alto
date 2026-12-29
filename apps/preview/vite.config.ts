// Preview: one original file (a PDF, a video, a recording, a picture, a table, code) shown in a viewer made for its kind
// (did:web:alto-os.com:apps:preview). A static bundle with one LiveWorker (backend/, a package), signed into its feed by
// scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10045, { backend: "backend" });
