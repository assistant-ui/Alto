// Blueprints: an appOS app of specs written as how the software is now. An agent's change to a spec applies at once and
// the owner looks at it; a philosophy, a constraint or a removal waits for him (backend/src/index.ts) (did:web:appos.assistant-ui.workers.dev:apps:blueprints). A static bundle with one
// LiveWorker (backend/, a package), signed and published with `pnpm app publish blueprints`
// (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10071, { backend: "backend" });
