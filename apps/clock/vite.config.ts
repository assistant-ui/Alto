// Clock: the time here and in the cities the person picks (did:web:alto-os.com:apps:clock). A
// static bundle with no backend, signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10076);
