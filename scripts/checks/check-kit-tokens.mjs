// The kit's tokens and toasts as Alto's shell shares them (packages/ui/src/kit/shared.css, --kit-*). Three checks:
//   - a token pasted into workers/dashboard/src/tailwind.css as its value instead of named (a shadow, the menu's glass
//     or its blur), which drifts from the kit the day the kit changes. The other tokens (a common color, the easing
//     curve) are left out: the shell has its own uses of those values;
//   - every class packages/ui/src/kit/toasts.tsx and notice.tsx give defined in toasts.css and notice.css, which alone draw them;
//   - shared.css's two dark blocks (a dark device; the shell's own dark, data-theme) setting the same --kit-* tokens
//     to the same values, each once.
// Exits 1 naming each problem.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../..");
const shared = readFileSync(join(root, "packages/ui/src/kit/shared.css"), "utf8");
const shell = readFileSync(join(root, "workers/dashboard/src/tailwind.css"), "utf8");
const tokens = new Map();
for (const [, name, value] of shared.matchAll(/^\s*(--kit-[\w-]+):\s*([^;]+);/gm)) {
  const v = value.trim().toLowerCase();
  if (/^--kit-(glass|shadow-|menu-blur)/.test(name)) tokens.set(v, name);
}
let bad = 0;
shell.split("\n").forEach((line, i) => {
  const code = line.replace(/\/\*.*?\*\//g, "").toLowerCase();
  for (const [v, name] of tokens)
    if (code.includes(v)) {
      bad++;
      console.error(`workers/dashboard/src/tailwind.css:${i + 1}: ${v} is the kit's ${name}: use var(${name})`);
    }
});
// The kit's toasts and Notice are each drawn by a sheet of their own (a page without kit.css shows them too, such as the
// shell): every class the piece gives is defined there. What Fold gives is sidebar.css's, and only closing needs it.
for (const piece of ["toasts", "notice"]) {
  const tsx = readFileSync(join(root, `packages/ui/src/kit/${piece}.tsx`), "utf8");
  const css = readFileSync(join(root, `packages/ui/src/kit/${piece}.css`), "utf8");
  const used = new Set([
    ...[...tsx.matchAll(/className="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)),
    ...[...tsx.matchAll(/cx\(([^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/"([\w-]+)"/g)].map((n) => n[1])),
  ]);
  for (const name of used)
    if (!new RegExp(`\\.${name}(?![\\w-])`).test(css)) {
      bad++;
      console.error(`packages/ui/src/kit/${piece}.tsx: class ${name} isn't in ${piece}.css, which alone draws it`);
    }
}
// Dark comes two ways (the device, for an app; the shell's own choice, data-theme): both of shared.css's dark blocks
// set the same --kit-* tokens to the same values, each once.
const darkBlock = (re) => {
  const m = re.exec(shared);
  if (!m) return undefined;
  const names = [...m[1].matchAll(/(--kit-[\w-]+):\s*([^;]+);/g)].map((d) => [d[1], d[2].trim()]);
  return names;
};
const device = darkBlock(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/);
const chosen = darkBlock(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/);
if (!device || !chosen) {
  bad++;
  console.error("packages/ui/src/kit/shared.css: its two dark blocks (device, data-theme) aren't both there");
} else {
  for (const [label, block] of [["device dark", device], ["data-theme dark", chosen]]) {
    const seen = new Set();
    for (const [name] of block) {
      if (seen.has(name)) {
        bad++;
        console.error(`packages/ui/src/kit/shared.css: ${name} is set twice in its ${label} block`);
      }
      seen.add(name);
    }
  }
  const a = new Map(device), b = new Map(chosen);
  for (const name of new Set([...a.keys(), ...b.keys()]))
    if (a.get(name) !== b.get(name)) {
      bad++;
      console.error(`packages/ui/src/kit/shared.css: ${name} is ${a.get(name) ?? "not set"} for a dark device but ${b.get(name) ?? "not set"} for the shell's dark: set it the same in both`);
    }
}
process.exit(bad ? 1 : 0);
