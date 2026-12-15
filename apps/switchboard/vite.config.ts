// Switchboard: one MCP endpoint for every tool your agents use
// (did:web:appos.assistant-ui.workers.dev:apps:switchboard). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10060, { backend: "backend" });
