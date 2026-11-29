// Baseline: notes in one file, live for everyone on it and for their agents
// (did:web:appos.assistant-ui.workers.dev:apps:baseline). A static bundle with one LiveWorker (backend/, a package aui-build builds), signed and published with `pnpm baseline:publish`
// (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "baseline", 10064, { backend: "backend" });
