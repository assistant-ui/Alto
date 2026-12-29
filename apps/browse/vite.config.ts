// Browse: the person's files on every host, as a file manager shows them
// (did:web:alto-os.com:apps:browse). A static bundle with no backend: it is a screen over what
// alto.files gives. Signed into its feed by scripts/app-publish.mjs.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10060);
