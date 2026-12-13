// Calendar: today's and upcoming events from the person's Google Calendar, through Google Calendar Connector, a service
// app (did:web:appos.assistant-ui.workers.dev:apps:calendar). A static bundle with a server (server/index.ts), which
// calls the connector's actions through appOS; signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10055, { server: "server/index.ts" });
