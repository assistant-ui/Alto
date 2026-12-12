// Lightbox: the appOS app that lays out a scene source's screens as live frames, with pins
// (did:web:appos.assistant-ui.workers.dev:apps:lightbox). A static bundle,
// signed and published with `pnpm app publish lightbox` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "lightbox", 10068);
