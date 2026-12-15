import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "..");

// The page's own modules (not the examples it loads by glob): every file gallery/main.tsx and the Worker reach through
// relative imports. Vite's dev server externalizes Node's modules for the browser, and an import of one fails the page
// at load, even where `vite build` would have shaken it out.
function reached(entry: string, seen = new Set<string>()): Set<string> {
  if (seen.has(entry)) return seen;
  seen.add(entry);
  const text = readFileSync(entry, "utf8");
  for (const [, spec] of text.matchAll(/^\s*(?:import|export)\b[^"']*?["'](\.[^"']+)["']/gm)) {
    reached(resolve(dirname(entry), spec), seen);
  }
  return seen;
}

test("the page's modules import nothing of Node's", () => {
  for (const entry of ["gallery/main.tsx", "gallery/worker.ts"]) {
    for (const file of reached(resolve(root, entry))) {
      if (!/\.(ts|tsx)$/.test(file)) continue;
      const text = readFileSync(file, "utf8");
      const node = [...text.matchAll(/^\s*(?:import|export)\b[^"']*?["'](node:[^"']+)["']/gm)].map((m) => m[1]);
      assert.deepEqual(node, [], `${relative(root, file)}, which ${entry} loads, imports ${node.join(", ")}`);
    }
  }
});
