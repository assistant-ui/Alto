// Tic-tac-toe: a game against your agent, live for everyone on the file and for their agents
// (did:web:alto-os.com:apps:tictactoe). A static bundle with one LiveWorker (backend/, a
// package), signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10047, { backend: "backend" });
