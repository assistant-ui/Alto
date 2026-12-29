// A page's file that isn't there for a moment (a deploy still reaching Cloudflare's machines) is asked for again. The shell
// and the landing page both build with this, and it brings the two halves together, so neither page has one alone:
// - what the page's HTML names: the inline script its index.html has as %ALTO_ENTRY_RETRY% (workers/dashboard/entry-retry.ts);
// - every lazy import: they go through Vite's preload helper, which gets workers/dashboard/src/lib/chunk-retry.ts around it.
import { join } from "node:path";
import type { Plugin } from "vite";
import { ENTRY_RETRY } from "../../workers/dashboard/entry-retry.ts";

const RETRY = join(import.meta.dirname, "../../workers/dashboard/src/lib/chunk-retry.ts");
const EXPORT = "export const __vitePreload =";

export function fileRetry(): Plugin {
  return {
    name: "alto:file-retry",
    config: () => ({ define: { "import.meta.env.ALTO_ENTRY_RETRY": JSON.stringify(ENTRY_RETRY) } }),
    transform: {
      filter: { id: /vite\/preload-helper/ },
      handler(code) {
        if (!code.includes(EXPORT)) throw new Error("alto:file-retry: Vite's preload helper changed; lazy chunks would not be retried.");
        return { code: `import { retried } from ${JSON.stringify(RETRY)};\n${code.replace(EXPORT, "const loadOnce =")};\nexport const __vitePreload = (...args) => retried(() => loadOnce(...args), args);`, map: null };
      },
    },
  };
}
