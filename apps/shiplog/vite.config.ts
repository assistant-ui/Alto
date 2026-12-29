// Shiplog: a GitHub repository's commits (assistant-ui/alto for now), sorted and narrowed to one person
// (did:web:alto-os.com:apps:shiplog). A static page over GitHub (Alto's GitHub service), with one
// LiveWorker (backend/index.ts), the person's home file, keeping the index. Signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10053, { backend: "backend/index.ts" });
