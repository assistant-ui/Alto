// AI Gateway: the person's AI provider keys, serving every app's AI calls as their ai-gateway role
// (did:web:appos.assistant-ui.workers.dev:apps:aigateway). A static bundle with one LiveWorker (backend/, a package),
// signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10057, { backend: "backend" });
