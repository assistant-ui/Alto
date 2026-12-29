// TraceHub: an Alto app where each file is one TraceHub host (did:web:alto-os.com:apps:tracehub).
// A static bundle with one LiveWorker (backend/index.ts), signed and published with `pnpm app publish tracehub`
// (scripts/app-publish.mjs). TraceHub's own code is in upstream/ (`pnpm tracehub:sync`).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10073, { backend: "backend/index.ts" });
