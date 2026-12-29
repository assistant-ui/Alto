// Mint: your own app store, a deployments cloud for Alto apps (workers/cloud/apps/publishing/mint.ts)
// (did:web:alto-os.com:apps:mint). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10058, { backend: "backend" });
