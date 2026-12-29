// Kit: the design system of Alto apps, to look at (did:web:alto-os.com:apps:kit). A static bundle with one small
// LiveWorker (backend/index.ts), which keeps the piece a file is. It shows the real things: the kit's components and
// tokens, and the alto-app skill's own pages.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10050, { backend: "backend/index.ts" });
