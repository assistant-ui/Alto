// appOS's kit for a convert run's agent, mounted read-only at /appos (kit/README.md says what is in it): appOS's docs,
// fetched from the examples site when the kit is made, its SDK's guide and sources, two example apps, and its CLI with the packer it uses, from this runner's own build of the repo.
// Files only: the agent gets no access to appOS's repositories.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

/** The kit's sources, keyed by their paths in the repository ("./packages/appos-client/GUIDE.md"). */
const KIT_FILES = import.meta.glob(
  [
    "./packages/appos-client/GUIDE.md",
    "./packages/appos-client/package.json",
    "./packages/appos-client/src/**/*",
    // The SDK only: the build tools (appos(), the Next.js adapter, pack()) import appOS's workers/dashboard/src/lib by a path out of the
    // package, which breaks once an agent copies them into its repository. The kit's CLI packs and signs instead.
    "!./packages/appos-client/src/{vite,pack,default-manifest}.ts",
    "!./packages/appos-client/src/next/**",
    "./packages/appos-statewire/package.json",
    "./packages/appos-statewire/src/**/*",
    "./apps/baseline/**/*",
    "./apps/draw/**/*",
    "!**/node_modules/**",
    "!**/dist/**",
    "./apps/static-app.vite.ts",
    "./scripts/appos.mjs",
    "./workers/dashboard/src/lib/pack.ts",
    // The signing code scripts/appos.mjs and pack.ts import from source.
    "./workers/dashboard/src/lib/swbn/*.ts",
    "./apps/bakeoff/runner/kit/README.md",
  ],
  { base: "../../../", query: "?raw", import: "default", eager: true },
) as Record<string, string>;
/** Each kit file at its path in the kit. */
export function kitFiles(): Record<string, string> {
  const moves: [RegExp, string][] = [
    [/^\.\/apps\/bakeoff\/runner\/kit\//, ""],
    [/^\.\/apps\/baseline\//, "examples/baseline/"],
    [/^\.\/apps\/draw\//, "examples/draw/"],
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
/**
 * appOS's docs for app authors, as the examples site serves them (assistant-ui/appos-examples, gallery/docs/): the
 * spec, the essays and the guides, at their paths under docs/ in the kit. Fetched each time a convert run's kit is
 * made, so the kit has what the site has now. When the site doesn't answer within DOCS_DEADLINE_MS, or answers
 * something wrong, the kit takes the last docs this machine fetched (docs.json in BAKEOFF_HOME); with none, the run
 * fails with the reason. Packing and signing never fetch them.
 */
const DOCS_SITE = process.env.BAKEOFF_DOCS_SITE || "https://appos-examples.assistant-ui.workers.dev";
const DOCS_DEADLINE_MS = 60_000;
/** A page's path as the index may name it: plain folders and a name, ending .md or .svg. No "..", no absolute path. */
const DOC_PATH = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\.(?:md|svg)$/;
const MAX_DOCS = 200;

async function docsFiles(): Promise<Record<string, string>> {
  const deadline = AbortSignal.timeout(DOCS_DEADLINE_MS);
  const get = async (path: string) => {
    const url = `${DOCS_SITE}/docs/${path}`;
    try {
      const res = await fetch(url, { signal: AbortSignal.any([deadline, AbortSignal.timeout(15_000)]) });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      return await res.text();
    } catch (e) {
      const why = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError") ? "timed out" : e instanceof Error ? e.message : String(e);
      throw new Error(`appOS's docs for the kit: ${url} ${why}`);
    }
  };
  let files: unknown;
  try {
    files = (JSON.parse(await get("index.json")) as { files?: unknown }).files;
  } catch (e) {
    throw e instanceof SyntaxError ? new Error(`appOS's docs for the kit: ${DOCS_SITE}/docs/index.json is not JSON`) : e;
  }
  if (!Array.isArray(files) || files.length > MAX_DOCS || !files.some((f) => typeof f === "string" && f.endsWith(".md"))) {
    throw new Error(`appOS's docs for the kit: ${DOCS_SITE}/docs/index.json doesn't list pages`);
  }
  const bad = files.find((f) => typeof f !== "string" || !DOC_PATH.test(f));
  if (bad !== undefined) throw new Error(`appOS's docs for the kit: refused the path ${JSON.stringify(bad)} in ${DOCS_SITE}/docs/index.json`);
  return Object.fromEntries(await Promise.all((files as string[]).map(async (f) => [`docs/${f}`, await get(f)] as const)));
}

/** The docs fetched now, kept at `last` for next time; or, when the fetch fails, the last ones kept. */
async function docsOrLast(last: string): Promise<Record<string, string>> {
  try {
    const docs = await docsFiles();
    mkdirSync(dirname(last), { recursive: true });
    writeFileSync(`${last}.${process.pid}`, JSON.stringify(docs));
    renameSync(`${last}.${process.pid}`, last);
    return docs;
  } catch (e) {
    if (!existsSync(last)) throw e;
    console.warn(`${e instanceof Error ? e.message : e}; the kit has the docs fetched before (${last}).`);
    return JSON.parse(readFileSync(last, "utf8")) as Record<string, string>;
  }
}

/**
 * The kit's folder on this machine, written the first time this version of it is needed. `docs: false` leaves out
 * appOS's docs and fetches nothing: packing and signing need only the CLI.
 */
export async function ensureKit({ docs = true }: { docs?: boolean } = {}): Promise<string> {
  const home = process.env.BAKEOFF_HOME || join(homedir(), ".bakeoff");
  const files = { ...kitFiles(), ...(docs ? await docsOrLast(join(home, "docs.json")) : {}) };
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 12);
  const kit = join(home, `kit-${hash}`);
  if (existsSync(kit)) return kit;
  const making = `${kit}.${process.pid}`;
  rmSync(making, { recursive: true, force: true });
  for (const [path, text] of Object.entries(files)) {
    // Every file stays inside the kit, whatever named it.
    const at = resolve(making, path);
    if (!at.startsWith(resolve(making) + sep)) throw new Error(`The kit refused ${JSON.stringify(path)}: it is outside the kit`);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, text);
  }
  // The packer the image installs (Dockerfile), where appOS's CLI looks for it.
  symlinkSync("/usr/local/lib/node_modules", join(making, "node_modules"));
  renameSync(making, kit);
  return kit;
}
