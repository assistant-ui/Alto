#!/usr/bin/env node
// Keeps in a published package's dist/types only the declarations an `exports` entry's types reach (publishConfig's
// exports when it has them): `pnpm shell:build` and `pnpm client:build` run it after tsc, which writes one for every
// file under src/ and everything those import.
//
//   node scripts/prune-types.mjs packages/shell
//
// The TypeScript checker lists the files each entry loads; every other .d.ts goes, so the package ships no declaration a consumer can't reach. Then the
// declarations left are checked as a NodeNext consumer reads them, the strictest resolution: an import with no file
// extension (TS2834, the 0.0.2 break) or a declaration the trim dropped fails the build, and npm-publish.yml runs the build.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const dir = resolve(process.argv[2] ?? ".");
const types = join(dir, "dist/types");
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
const entries = Object.values(pkg.publishConfig?.exports ?? pkg.exports).map((e) => resolve(dir, e.types));
// The files given here, with no tsconfig: the entries and what they import, resolved as a bundler or Next.js app does.
const listed = execFileSync(
  process.execPath,
  [join(dir, "../../node_modules/typescript/bin/tsc"), "--ignoreConfig", "--listFilesOnly", "--module", "esnext", "--moduleResolution", "bundler", ...entries],
  { cwd: dir, encoding: "utf8" },
);
const reached = new Set(listed.split("\n").map((f) => f.trim()).filter(Boolean).map((f) => resolve(f)));
for (const entry of entries) if (!reached.has(entry)) throw new Error(`tsc didn't list ${entry}, an exports entry's types.`);

const dropped = [];
for (const file of readdirSync(types, { recursive: true, withFileTypes: true })) {
  const path = join(file.parentPath, file.name);
  if (file.isFile() && !reached.has(path)) dropped.push(path);
}
for (const path of dropped) rmSync(path);
// Folders the dropped files leave empty, deepest first.
for (const sub of readdirSync(types, { recursive: true, withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(d.parentPath, d.name)).sort().reverse()) {
  if (readdirSync(sub).length === 0) rmSync(sub, { recursive: true });
}
const keptFiles = [...reached].filter((f) => f.startsWith(`${types}/`));
// stripInternal drops only declared members: one in an inferred type (an object literal's) stays, for everybody to see.
const internal = keptFiles.filter((f) => readFileSync(f, "utf8").includes("@internal"));
if (internal.length) {
  console.error(`dist/types: marked @internal, but still in what the package ships: ${internal.map((f) => f.slice(types.length + 1)).join(", ")}. Declare its type as an interface's member.`);
  process.exit(1);
}
const kept = keptFiles.length;
console.log(`dist/types: kept the ${kept} declarations the exports reach; dropped ${dropped.length}${dropped.length ? `: ${dropped.map((f) => f.slice(types.length + 1)).join(", ")}` : ""}.`);

// The entries again, after the trim, as a NodeNext consumer's checker reads them (skipLibCheck off, as tsc's default).
try {
  execFileSync(
    process.execPath,
    [join(dir, "../../node_modules/typescript/bin/tsc"), "--ignoreConfig", "--noEmit", "--module", "nodenext", "--moduleResolution", "nodenext", ...entries],
    { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
} catch (e) {
  console.error(`${e.stdout ?? ""}${e.stderr ?? ""}`.trim());
  console.error("dist/types: the exports' declarations don't check under NodeNext (above), so a consumer on node16/nodenext can't use them.");
  process.exit(1);
}
console.log("dist/types: the exports' declarations check under NodeNext.");
