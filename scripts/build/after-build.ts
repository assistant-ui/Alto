import type { Plugin } from "vite";

/**
 * A plugin for what a build does once it has written its output. Only then: closeBundle also runs after a failed build,
 * without its error (Vite 8), and an error of `run`'s own would be the one shown (packages/sdk/src/vite.ts does the same).
 */
export function afterBuild(name: string, run: () => Promise<void>): Plugin {
  let written = false;
  return {
    name,
    apply: "build",
    buildStart: () => void (written = false),
    writeBundle: () => void (written = true),
    closeBundle: async () => void (written && (await run())),
  };
}
