// Files: the Alto app that lists every app's files, by host
// (did:web:alto-os.com:apps:files). A static bundle,
// signed and published with `pnpm app publish files` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10067);
