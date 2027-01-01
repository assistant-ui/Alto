// Hiring: the people who apply for a job in one file, for a person and their agent (did:web:alto-os.com:apps:hiring).
// A static bundle with one LiveWorker (backend/, a package).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10090);
