// patches/extension-host-own-origin.patch's extension host page as the app's build ships it (vite.config.ts). The page decides which parent it
// runs extensions for by Alto's companion rule, which lives in the sandbox (workers/sandbox/src/config.ts, companionPair): the
// build writes that function into the page's placeholder, so the page and the sandbox can't disagree. For a local
// sandbox (`<label>.localhost`), the page's CSP also takes the app's http origin, which 'self' and the patch's
// http://localhost:* don't cover; a build for the deployed sandbox leaves it out. Either way the CSP's hash of the
// page's inline script follows the script.
import { createHash } from "node:crypto";
import { APP_HOST_SUFFIXES, companionPair } from "../../../workers/sandbox/src/config";

/** Where the page is in the bundle. */
export const EXTENSION_HOST_PAGE = "vscode/out/vs/workbench/services/extensions/worker/webWorkerExtensionHostIframe.html";

/** Written by patches/extension-host-own-origin.patch into the built workbench, so its "appos" stays with it. */
const PLACEHOLDER = "undefined/*appos:companion-app*/";
const LOCAL_SOURCE = "http://*.localhost:*";

export function extensionHostPage(html: string, { local }: { local: boolean }): string {
  if (!html.includes(PLACEHOLDER)) throw new Error(`${EXTENSION_HOST_PAGE} has no ${PLACEHOLDER}: build the workbench again (node apps/code/workbench/build.ts).`);
  let page = html.replace(PLACEHOLDER, `(${companionPair.toString()})(location.origin, ${JSON.stringify(APP_HOST_SUFFIXES)}, true)`);
  if (local) page = page.replace(/(script-src [^;]*) blob:;/, `$1 ${LOCAL_SOURCE} blob:;`).replace(/(connect-src [^;]*?http:\/\/localhost:\*)/, `$1 ${LOCAL_SOURCE}`);
  const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? "";
  return page.replace(/'sha256-[A-Za-z0-9+/=]+'/, `'sha256-${createHash("sha256").update(script).digest("base64")}'`);
}
