// appOS's kit for a convert run's agent, mounted read-only at /appos (kit/README.md says what is in it): appOS's docs,
// its SDK's sources, two example apps, and its CLI with the packer it uses, from this runner's own build of the repo.
// Files only: the agent gets no access to appOS's repositories.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** The kit's sources, keyed by their paths in the repository ("./docs/backend.md"). */
const KIT_FILES = import.meta.glob(
  [
    // The docs an agent making an app needs; the rest of docs/ is about running appOS itself.
    "./docs/{backend,host-contract,appos-cli,nextjs,oauth}.md",
    "./apps/docs/content/01-spec/*.md",
    "./packages/appos-client/package.json",
    "./packages/appos-client/src/**/*",
    // The SDK only: the build tools (appos(), the Next.js adapter, pack()) import appOS's src/lib by a path out of the
    // package, which breaks once an agent copies them into its repository. The kit's CLI packs and signs instead.
    "!./packages/appos-client/src/{vite,pack,default-manifest}.ts",
    "!./packages/appos-client/src/next/**",
    "./packages/appos-statewire/package.json",
    "./packages/appos-statewire/src/**/*",
    "./apps/baseline/**/*",
    "./examples/draw/**/*",
    "!**/node_modules/**",
    "!**/dist/**",
    "./apps/static-app.vite.ts",
    "./scripts/appos.mjs",
    "./src/lib/pack.ts",
    // The signing code scripts/appos.mjs and pack.ts import from source.
    "./src/lib/swbn/*.ts",
    "./apps/bakeoff/runner/kit/README.md",
  ],
  { base: "../../../", query: "?raw", import: "default", eager: true },
) as Record<string, string>;
/** Each kit file at its path in the kit. */
export function kitFiles(): Record<string, string> {
  const moves: [RegExp, string][] = [
    [/^\.\/apps\/bakeoff\/runner\/kit\//, ""],
    [/^\.\/apps\/docs\/content\/01-spec\//, "docs/spec/"],
    [/^\.\/apps\/baseline\//, "examples/baseline/"],
    [/^\.\//, ""],
  ];
  return Object.fromEntries(
    Object.entries(KIT_FILES).map(([path, text]) => {
      const [re, to] = moves.find(([re]) => re.test(path))!;
      const at = path.replace(re, to);
      // The SDK's packages name each other as workspace packages; in the kit, as the folders beside them.
      return [at, at === "packages/appos-statewire/package.json" ? text.replace('"@assistant-ui/appos": "workspace:*"', '"@assistant-ui/appos": "file:../appos-client"') : text];
    }),
  );
}
/** The kit's folder on this machine, written the first time this version of it is needed. */
export function ensureKit(): string {
  const files = kitFiles();
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
  const kit = join(process.env.BAKEOFF_HOME || join(homedir(), ".bakeoff"), `kit-${hash}`);
  if (existsSync(kit)) return kit;
  const making = `${kit}.${process.pid}`;
  rmSync(making, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(making, path)), { recursive: true });
    writeFileSync(join(making, path), text);
  }
  // The packer the image installs (Dockerfile), where appOS's CLI looks for it.
  symlinkSync("/usr/local/lib/node_modules", join(making, "node_modules"));
  renameSync(making, kit);
  return kit;
}
