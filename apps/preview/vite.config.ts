// Preview: one original file (a PDF, a video, a recording, a picture, a table, code) shown in a viewer made for its kind
// (did:web:alto-os.com:apps:preview). A static bundle with one LiveWorker (backend/, a package), signed into its feed by
// `pnpm app publish`.
import { mergeConfig } from "vite";
import { staticApp } from "../static-app.vite.ts";

// Safari can keep a failed module preload across a reload. Let each viewer's import fetch its code directly.
export default mergeConfig(staticApp(import.meta.dirname, 10045), {
  build: { modulePreload: false },
});
