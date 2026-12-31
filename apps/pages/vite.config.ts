// Pages: a page to write on, one per file, live for everyone on it and for their agents
// (did:web:alto-os.com:apps:pages). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { mergeConfig } from "vite";
import { staticApp } from "../static-app.vite.ts";
import { sandboxPackages } from "../shared/sandbox/packages.ts";

export default mergeConfig(staticApp(import.meta.dirname, 10043, { startup: ["src/main.tsx"] }), { plugins: [sandboxPackages()] });
