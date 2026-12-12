// CodeStorage: an appOS app where each file is one git repository
// (did:web:appos.assistant-ui.workers.dev:apps:codestorage). A static bundle,
// signed and published with `pnpm app publish codestorage` (scripts/app-publish.mjs).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, "codestorage", 10069, { backend: "backend/index.ts" });
