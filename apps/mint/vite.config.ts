// Mint: your own app store, a deployments cloud for appOS apps (cloud/mint.ts)
// (did:web:appos.assistant-ui.workers.dev:apps:mint). A static bundle with one LiveWorker (backend/, a package
// aui-build builds), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "mint", 10058, { backend: "backend" });
