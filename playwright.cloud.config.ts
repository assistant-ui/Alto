import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { defineConfig, devices } from "@playwright/test";
import { DEFAULT_PORT_BASE, isFree, portsFor, reservePortBase } from "./tests/cloud/ports.ts";
import "./tests/localhost-dns.ts";

// The cloud suites (tests/cloud): the dashboard, sandbox and cloud workers
// under `wrangler dev --env test`, against a mock accounts issuer
// (tests/cloud/mock-accounts.ts). The sandbox and the cloud share one wrangler
// process; the dashboard reaches the cloud through wrangler's dev registry.
//   pnpm test:cloud
//   pnpm test:cloud tests/cloud/harvest-api.spec.ts --project=api   one file, one project
// Name the project with `=` (or put the files first): Playwright 1.64 reads every
// word after `--project ` as another project name, so `--project api <file>`
// fails with Project(s) "<file>" not found.
//
// Ports come from one base (tests/cloud/ports.ts): by default the dashboard
// on :10071, the sandbox and cloud on :10072 and mock accounts on :10125.
// When those are busy (another worktree's run), the run takes the next free
// base and says so. APPOS_TEST_PORT_BASE=10171 pins a base; only then are
// servers already running on its ports reused.
if (!process.env.APPOS_TEST_PORT_BASE) {
  const base = await reservePortBase();
  if (base !== DEFAULT_PORT_BASE) console.log(`Cloud suites: ports from ${DEFAULT_PORT_BASE} are busy, so this run uses APPOS_TEST_PORT_BASE=${base}.`);
  process.env.APPOS_TEST_PORT_BASE = String(base);
}
const base = Number(process.env.APPOS_TEST_PORT_BASE);
if (!Number.isInteger(base)) throw new Error(`APPOS_TEST_PORT_BASE must be a port number, not ${process.env.APPOS_TEST_PORT_BASE}`);
const ports = portsFor(base);
const dashboard = `http://localhost:${ports.dashboard}`;

// The run's own wrangler files, per base: its dev registry (so workers from
// another run never bind to this one's), its copies of the test configs, and
// its builds: the dashboard's and the sandbox's have this run's ports baked
// in, so two stacks from one worktree on different bases each serve their own
// (one shared folder let the second stack's build break the first's app frames).
const run = join(".wrangler", `test-${base}`);
mkdirSync(join(import.meta.dirname, run, "registry"), { recursive: true });
// A run that starts its own stack starts it on fresh storage: wrangler dev keeps it in the run's folder
// (.wrangler/state beside the test configs), and what earlier runs left there adds up (the cloud keeps at most 50
// builds of an app, so 50 draw.spec.ts repeats filled it). Not in a test worker, which loads this config too, and
// not under servers already running on a pinned base, which the run reuses.
if (!process.env.TEST_WORKER_INDEX && (await Promise.all([ports.dashboard, ports.sandbox].map(isFree))).every(Boolean)) {
  rmSync(join(import.meta.dirname, run, ".wrangler", "state"), { recursive: true, force: true });
}
const dashboardBuild = join(import.meta.dirname, run, "dist-cloud-e2e");
const sandboxBuild = join(import.meta.dirname, run, "sandbox-dist");

/**
 * A wrangler config with its test ports moved to this run's (every
 * `localhost:<default port>` in it) and its paths made absolute, written to
 * the run's folder; `assets`: the build it serves instead of the config's.
 * Returns its path for `wrangler dev -c`.
 */
function testConfig(src: string, name: string, assets?: string): string {
  const defaults = portsFor(DEFAULT_PORT_BASE);
  const to: Record<string, number> = { [defaults.dashboard]: ports.dashboard, [defaults.sandbox]: ports.sandbox, [defaults.accounts]: ports.accounts };
  const from = new RegExp(`localhost:(${Object.keys(to).join("|")})\\b`, "g");
  const dir = dirname(join(import.meta.dirname, src));
  const text = readFileSync(join(import.meta.dirname, src), "utf8").replace(/("(?:\\.|[^"\\])*")|\/\/.*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? "");
  const config = JSON.parse(text, (_, v) => (typeof v === "string" ? v.replace(from, (_, port: string) => `localhost:${to[port]}`) : v));
  config.main = resolve(dir, config.main);
  for (const c of [config, ...Object.values(config.env ?? {})] as { assets?: { directory?: string } }[]) {
    if (c.assets?.directory) c.assets.directory = assets ?? resolve(dir, c.assets.directory);
  }
  const out = join(run, name);
  const file = join(import.meta.dirname, out);
  const json = `${JSON.stringify(config, null, 2)}\n`;
  // Written only when it changes: wrangler reloads on a config change, and every test worker loads this config too.
  if (!existsSync(file) || readFileSync(file, "utf8") !== json) writeFileSync(file, json);
  return out;
}

const env = { WRANGLER_SEND_METRICS: "false", WRANGLER_REGISTRY_PATH: join(import.meta.dirname, run, "registry") };
const wranglerDev = (port: number, inspector: number) =>
  `--env test --port ${port} --inspector-port ${inspector} --ip 127.0.0.1 --show-interactive-dev-session=false`;
// The sandbox lets this run's dashboard in as a parent (sandbox/src/config.ts): its pages at build time, its worker through a define.
const parents = `http://localhost:${ports.dashboard},http://127.0.0.1:${ports.dashboard}`;

/**
 * The run's file filters (`pnpm test:cloud oauth`) match a spec's path from the repo root, so `oauth` runs
 * oauth.spec.ts and oauth-ui.spec.ts wherever the checkout is. Playwright matches them against each file's absolute
 * path, so a worktree whose own path had the word ran every spec (Harvest h_gWKYiSnDTTPi). The filters are the CLI's
 * own parse of its arguments; each is read as Playwright reads it (`/re/flags`, a trailing `:line:column`), and only
 * the specs one matches are the run's. None given (and in a test worker): every spec.
 */
function specsMatchingFilters(testDir: string): RegExp[] | undefined {
  if (process.env.TEST_WORKER_INDEX) return undefined;
  type Cli = { program?: { commands: { name(): string; args: string[] }[] } };
  const cli = createRequire(import.meta.url).main?.require("playwright/lib/program") as Cli | undefined;
  const filters = cli?.program?.commands.find((c) => c.name() === "test")?.args ?? [];
  if (!filters.length) return undefined;
  const res = filters.map((arg) => {
    const file = /^(.*?):(\d+):?(\d+)?$/.exec(arg)?.[1] ?? arg;
    const re = /^\/(.*)\/([gi]*)$/.exec(file);
    return re ? new RegExp(re[1]!, re[2]!.replace("g", "")) : new RegExp(file, "i");
  });
  const dir = join(import.meta.dirname, testDir);
  const specs = readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".spec.ts"));
  return specs
    .map((f) => join(dir, f))
    .filter((file) => res.some((re) => re.test(relative(import.meta.dirname, file))))
    .map((file) => new RegExp(`^${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`));
}

const WRANGLER_STOP = { signal: "SIGTERM", timeout: 10_000 } as const;

export default defineConfig({
  testDir: "tests/cloud",
  testMatch: specsMatchingFilters("tests/cloud"),
  timeout: 60_000,
  fullyParallel: true,
  use: { baseURL: dashboard, ...devices["Desktop Chrome"] },
  // A test's tags pick its projects, so a new spec needs no change here: untagged, it runs in api.
  projects: [
    { name: "api", grepInvert: /@e2e|@phone|@live/ },
    // Through the dashboard's pages: { tag: "@e2e" }.
    { name: "e2e", grep: /@e2e/ },
    // Home on a phone: long press for a file's menu, files whose app isn't here (WebKit, iPhone screen and touch). { tag: ["@e2e", "@phone"] }.
    { name: "phone", grep: /@phone/, use: { ...devices["iPhone 15"] } },
    // By hand, after a deploy: APPOS_LIVE=1 … --project=live (skips otherwise). { tag: "@live" }.
    { name: "live", grep: /@live/ },
  ],
  // Playwright starts these one at a time, each once the one before answers.
  // Every build a test runs passes --bypass-lock: Vite 8.4 refuses to build a config while another build of it runs
  // in the project, and these builds (and the specs' app builds) each write their own folder, so they may.
  // wrangler dev stops on SIGTERM, which lets it remove its miniflare-* folders from TMPDIR; the default SIGKILL left them.
  webServer: [
    {
      command: "node tests/cloud/mock-accounts.ts",
      url: `http://localhost:${ports.accounts}/health`,
      reuseExistingServer: true,
    },
    // The dashboard first, so the cloud's readiness check can go through it (and the cloud's STORE_FILES binding finds it).
    {
      command: `VITE_APPOS_SANDBOX_PORT=${ports.sandbox} VITE_APPOS_DEV_REMOTE_ORIGINS=${dashboard} pnpm exec vite build --mode e2e --bypass-lock --outDir ${dashboardBuild} --emptyOutDir --logLevel warn && pnpm exec wrangler dev -c ${testConfig("wrangler.dashboard.jsonc", "dashboard.json", dashboardBuild)} ${wranglerDev(ports.dashboard, ports.dashboardInspector)}`,
      url: `${dashboard}/`,
      env,
      reuseExistingServer: true,
      timeout: 180_000,
      gracefulShutdown: WRANGLER_STOP,
    },
    {
      // The sandbox's two builds (package.json sandbox:build), into this run's folder.
      command: `pnpm exec vite build --bypass-lock -c sandbox/vite.config.ts --outDir ${sandboxBuild} --emptyOutDir && pnpm exec vite build --bypass-lock -c sandbox/vite.sw.config.ts --outDir ${sandboxBuild} && pnpm exec wrangler dev -c ${testConfig("sandbox/wrangler.jsonc", "sandbox.json", sandboxBuild)} -c ${testConfig("cloud/wrangler.jsonc", "cloud.json")} ${wranglerDev(ports.sandbox, ports.sandboxInspector)} --define 'import.meta.env.VITE_APPOS_TEST_PARENTS:${JSON.stringify(parents)}'`,
      // Ready when the dashboard reaches it: the cloud's own 401 for a signed-out token request (503 until then).
      url: `${dashboard}/api/cloud/token`,
      // The test dashboard serves its store's builds by hash over http: the sandbox may read them (its .localhost
      // origins only; src/lib/remote-apps.ts DEV_REMOTE_ORIGINS for the shell's half).
      env: { ...env, VITE_APPOS_TEST_PARENTS: parents, VITE_APPOS_DEV_REMOTE_ORIGINS: dashboard },
      reuseExistingServer: true,
      timeout: 180_000,
      gracefulShutdown: WRANGLER_STOP,
    },
  ],
});
