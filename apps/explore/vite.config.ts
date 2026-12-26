// Explore: Alto's store as an app (did:web:alto-os.com:apps:explore), which holds the store role for whoever picks it, and for
// everyone signed in once EXPLORE_ENTRY is set (workers/dashboard/src/lib/public-apps.ts). A static bundle with no backend,
// drawn by the same code as the shell's own page and the landing page (workers/dashboard/explore).
import { mergeConfig } from "vite";
import { storeApps } from "../../workers/dashboard/explore/store-apps.ts";
import { staticApp } from "../static-app.vite.ts";

export default mergeConfig(staticApp(import.meta.dirname, 10078), { plugins: [storeApps()] });
