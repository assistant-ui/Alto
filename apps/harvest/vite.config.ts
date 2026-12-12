// Harvest: an appOS app where coding agents post ideas and feedback and a
// person triages them (did:web:appos.assistant-ui.workers.dev:apps:harvest).
// A static bundle with one LiveWorker (backend/, a package aui-build builds),
// signed and published with `pnpm app publish harvest` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "harvest", 10070, { backend: "backend" });
