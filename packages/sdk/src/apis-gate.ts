// A build's check of its manifest's alto.apis, for the apps that list theirs by hand (apps/static-app.vite.ts, and the
// Board, which takes this module at a commit of Alto): Alto refuses a call to an API the manifest doesn't list
// ("not-declared"), so a build whose code calls one it doesn't list fails. alto() (vite.ts) adds it instead. No export
// of the package.
import type { Plugin } from "vite";
import { ApiUses, scriptLanguage, type Uncommented } from "./apis.ts";

/** By Vite's own parser, which says where each comment is: the rest stays as it was written. */
export const uncommented: Uncommented = async (code, file) => {
  const lang = scriptLanguage(file);
  if (!lang) return code;
  const { parseSync } = await import("vite");
  const { comments, errors } = parseSync(file.split("?")[0]!, code, { lang });
  if (errors.length) return code;
  let out = "";
  let at = 0;
  for (const { start, end } of comments) {
    out += `${code.slice(at, start)} `;
    at = end;
  }
  return out + code.slice(at);
};

/**
 * `listed` reads the manifest's alto.apis, `manifest` names the file to add to, and `done` gets what this build's code
 * calls, once it passed.
 */
export function apisGate(name: string, { root, manifest, listed, done }: { root: string; manifest: string; listed: () => readonly string[]; done?: (uses: ApiUses) => void }): Plugin {
  let uses = new ApiUses(root, uncommented);
  return {
    name: `${name}-apis`,
    apply: "build",
    buildStart() {
      uses = new ApiUses(root, uncommented);
    },
    transform: {
      order: "pre",
      async handler(code, id) {
        await uses.scan(code, id);
        return undefined;
      },
    },
    generateBundle() {
      uses.check(manifest, listed());
      done?.(uses);
    },
  };
}
