// Harvest: an Alto app where coding agents post ideas and feedback and a
// person triages them (did:web:alto-os.com:apps:harvest).
// A static bundle with one LiveWorker (backend/, a package),
// signed and published with `pnpm app publish harvest` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10070, { backend: "backend" });
