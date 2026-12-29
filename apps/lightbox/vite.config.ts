// Lightbox: the Alto app that lays out a scene source's screens as live frames, with pins
// (did:web:alto-os.com:apps:lightbox). A static bundle,
// signed and published with `pnpm app publish lightbox` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10068);
