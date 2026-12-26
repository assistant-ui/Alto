// Chat: Alto's assistant as an app (did:web:alto-os.com:apps:chat). It answers with the person's own model and makes
// apps for them through alto.drafts. A static bundle with one LiveWorker (backend/, a package), signed into its feed by
// scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10077, { backend: "backend" });
