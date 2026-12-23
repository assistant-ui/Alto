import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10077, { backend: "backend/index.ts" });
