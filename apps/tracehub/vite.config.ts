// TraceHub: an appOS app where each file is one TraceHub host (did:web:appos.assistant-ui.workers.dev:apps:tracehub).
// A static bundle with one LiveWorker (backend/index.ts), signed and published with `pnpm app publish tracehub`
// (scripts/app-publish.mjs). TraceHub's own code is in upstream/ (`pnpm tracehub:sync`).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "tracehub", 10063, { backend: "backend/index.ts" });
