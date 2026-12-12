// Blueprints: an appOS app of specs written as how the software is now, where agents propose every change and the
// owner acknowledges each one (did:web:appos.assistant-ui.workers.dev:apps:blueprints). A static bundle with one
// LiveWorker (backend/, a package aui-build builds), signed and published with `pnpm app publish blueprints`
// (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "blueprints", 10071, { backend: "backend" });
