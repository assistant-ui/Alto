// A build's check of its manifest's alto.apis, for the apps that list theirs by hand (apps/static-app.vite.ts, and the
// Board, which takes this module at a commit of Alto): Alto refuses a call to an API the manifest doesn't list
// ("not-declared"), so a build whose code calls one it doesn't list fails. alto() (vite.ts) adds it instead. No export
// of the package.
import type { Plugin } from "vite";
import { ApiUses } from "./apis.ts";

/**
 * `listed` reads the manifest's alto.apis, `manifest` names the file to add to, and `done` gets what this build's code
 * calls, once it passed.
 */
export function apisGate(name: string, { root, manifest, listed, done }: { root: string; manifest: string; listed: () => readonly string[]; done?: (uses: ApiUses) => void }): Plugin {
  let uses = new ApiUses(root);
  return {
    name: `${name}-apis`,
    apply: "build",
    buildStart() {
      uses = new ApiUses(root);
    },
    transform: {
      order: "pre",
      handler(code, id) {
        uses.scan(code, id);
        return undefined;
      },
    },
    generateBundle() {
      const missing = uses.missing(listed());
      if (missing.length) this.error(`${manifest}: add ${missing.map((a) => `"${a}"`).join(", ")} to alto.apis (${uses.why(missing)}).`);
      done?.(uses);
    },
  };
}
