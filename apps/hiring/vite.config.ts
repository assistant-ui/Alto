// Hiring: a job's applications in one file, live for everyone on it and for their agents
// (did:web:alto-os.com:apps:hiring). A static bundle with one LiveWorker (backend/, a package).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10090, { screens: [{ html: "candidate.html", type: "candidate", action: "respond", calls: ["application"] }] });
