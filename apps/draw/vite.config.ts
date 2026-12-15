// Draw: a shared whiteboard, one board per file (did:web:simonfarshid.com:apps:draw). A static bundle with one
// LiveWorker (backend/index.ts, an entry file), signed into its feed by scripts/app-publish.mjs (`pnpm app publish draw`).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10075, { backend: "backend/index.ts" });
