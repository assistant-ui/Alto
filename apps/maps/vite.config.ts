// Maps: a map of the world from OpenStreetMap, with search (did:web:alto-os.com:apps:maps). A static bundle with one
// LiveWorker (backend/, a package), signed into its feed by scripts/app-publish.mjs. MapLibre is a chunk of its own,
// loaded once the page is up (src/map.tsx).
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10039);
