// Verifies Alto's Reference (gallery/api/) against the codebase and reports coverage across Alto's public
// boundaries: Frame Protocol, Web Sandbox, App SDK (@alto-os/sdk), Shell API (@alto-os/shell), and CLI (alto).
//
// Parses the live implementation files with Vite's AST parser to extract `alto:*` protocol identifiers and `/__alto/*`
// reserved sandbox endpoint, checks coverage across gallery/api/frame-protocol.md and gallery/api/web-sandbox.md,
// and flags undocumented or stale entries. Alto's code outside the examples app links only to its pages and files
// that are there (checkGalleryLinks).
//
//   node scripts/api-coverage.ts          human-readable coverage report (exits 1 on drift in documented surfaces)
//   node scripts/api-coverage.ts --json   machine-readable report for coding agents
//   node scripts/api-coverage.ts --push <from> <to>   what Alto's pre-push check asks of the commits it pushes: the links
//                                         into the examples app (exits 1 on a broken one), and, only when they touch what
//                                         the protocol is read from, a note for each name the reference lacks or keeps
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { packageExports, parse, walk, type Node } from "./coverage.ts";
import { NUMBERED } from "./examples.ts";
import { apiPagePath, headingId, PAGE_FILE, REFERENCE_LEGACY_SLUGS, REFERENCE_SLUG } from "../gallery/doc-names.ts";
import { Marked } from "marked";

const APP_ROOT = resolve(import.meta.dirname, "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");
const API_DIR = join(APP_ROOT, "gallery/api");
const FRAME_PAGE = join(API_DIR, "frame-protocol.md");
const SANDBOX_PAGE = join(API_DIR, "web-sandbox.md");

const PROTOCOL_FILES = [
  "workers/sandbox/src",
  "packages/shell/src",
  "packages/sdk/src/index.ts",
  "packages/sdk/src/page",
  "packages/sdk/src/next/page.ts",
  // What an app's page hears through the kit: the shell names the account's changes from a variable (account/session.ts onSignIn).
  "packages/ui/src",
  "workers/dashboard/src/runtime/sandbox",
  "workers/dashboard/src/apps/moves/did-moves.ts",
  "workers/dashboard/src/apps/updates/apply.ts",
  "workers/dashboard/src/apps/updates/open.ts",
  "workers/dashboard/src/runtime/sandbox/origins.ts",
  "workers/dashboard/src/apps/install/store-boot.ts",
];

// Internal strings used only for database names, dashboard events, Web Locks, localStorage keys and a history step's state.
const NON_WIRE_STRINGS = new Set([
  "alto:asked",
  "alto:files",
  "alto:navigation",
  "alto:running:",
  "alto:tried:",
  "alto:version",
]);

const WIRE_RE = /^alto:[a-z0-9:_-]+$/;
const ENDPOINT_RE = /^\/__(?:alto|appos)\/[a-z0-9./_-]*$/;

function walkFiles(target: string, ext: RegExp): string[] {
  const full = resolve(REPO_ROOT, target);
  if (!existsSync(full)) return [];
  if (!statSync(full).isDirectory()) return ext.test(full) ? [full] : [];
  const out: string[] = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name.startsWith(".")) continue;
    const p = join(full, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(p, ext));
    else if (ext.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(p);
  }
  return out.sort();
}

function parseFile(file: string): Node[] {
  return parse(relative(REPO_ROOT, file), readFileSync(file, "utf8"));
}

/** Extracts the protocol’s `alto:*` string literals and the repo-relative source files that reference it. */
function extractWireMessages(): Map<string, string[]> {
  const map = new Map<string, Set<string>>();
  for (const target of PROTOCOL_FILES) {
    for (const file of walkFiles(target, /\.tsx?$/)) {
      const rel = relative(REPO_ROOT, file);
      walk(parseFile(file), (n) => {
        if (n.type !== "Literal" || typeof n.value !== "string") return;
        if (!WIRE_RE.test(n.value) || NON_WIRE_STRINGS.has(n.value)) return;
        let set = map.get(n.value);
        if (!set) map.set(n.value, (set = new Set()));
        set.add(rel);
      });
    }
  }
  return new Map([...map.entries()].sort().map(([k, s]) => [k, [...s].sort()]));
}

/** Extracts every reserved `/__alto/*` and `/__appos/*` path exported from workers/sandbox/src/config.ts. */
function extractSandboxEndpoints(): string[] {
  const file = resolve(REPO_ROOT, "workers/sandbox/src/config.ts");
  const constants = new Map<string, string>();
  const endpoints = new Set<string>();
  const resolveExpr = (expr: Node | undefined): string | undefined => {
    if (!expr) return undefined;
    if (expr.type === "Literal" && typeof expr.value === "string") return expr.value;
    if (expr.type === "TemplateLiteral") {
      const quasis = expr.quasis as { value: { cooked?: string; raw: string } }[];
      const exprs = expr.expressions as Node[];
      let out = "";
      for (let i = 0; i < quasis.length; i++) {
        out += quasis[i].value.cooked ?? quasis[i].value.raw;
        if (i < exprs.length) {
          const id = exprs[i];
          const val = id.type === "Identifier" ? constants.get(String(id.name)) : undefined;
          if (val === undefined) return undefined;
          out += val;
        }
      }
      return out;
    }
    return undefined;
  };
  for (const node of parseFile(file)) {
    const decl = node.type === "ExportNamedDeclaration" ? (node.declaration as Node | null) : node;
    if (!decl || decl.type !== "VariableDeclaration") continue;
    for (const d of decl.declarations as Node[]) {
      const id = d.id as { type: string; name?: string };
      if (id.type !== "Identifier" || !id.name) continue;
      const val = resolveExpr(d.init as Node | undefined);
      if (val === undefined) continue;
      constants.set(id.name, val);
      if (ENDPOINT_RE.test(val)) endpoints.add(val);
    }
  }
  return [...endpoints].sort();
}

function readMarkdownFile(file: string): { file: string; text: string }[] {
  if (!existsSync(file)) return [];
  return [{ file: relative(REPO_ROOT, file), text: readFileSync(file, "utf8") }];
}

function readMarkdownDir(dir: string): { file: string; text: string }[] {
  if (!existsSync(dir)) return [];
  return walkFiles(dir, /\.md$/).map((file) => ({ file: relative(REPO_ROOT, file), text: readFileSync(file, "utf8") }));
}

function extractBackticked(docs: { text: string }[], re: RegExp): Set<string> {
  const found = new Set<string>();
  for (const { text } of docs) {
    for (const m of text.matchAll(/`([^`\n]+)`/g)) {
      const token = m[1].trim();
      if (re.test(token)) found.add(token);
    }
  }
  return found;
}

/** Every route of the examples app (#/<slug>): a Docs page's, with its headings' ids, or an example's (no ids checked). */
function galleryRoutes(): Map<string, Set<string> | undefined> {
  const inline = new Marked();
  const routes = new Map<string, Set<string> | undefined>();
  for (const root of [join(APP_ROOT, "gallery/docs"), API_DIR]) {
    for (const file of walkFiles(root, /\.md$/)) {
      const path = relative(root, file);
      const slug = path === "web-sandbox.md" ? REFERENCE_SLUG : PAGE_FILE.exec(apiPagePath(path))?.[2];
      if (!slug) continue;
      // Use the same rendered heading IDs as the gallery. A heading on another page isn't a match.
      const ids = new Set([...readFileSync(file, "utf8").matchAll(/^#{2,6} (.+)$/gm)].map((h) => headingId(inline.parseInline(h[1]) as string)));
      routes.set(slug, ids);
    }
  }
  for (const legacy of Object.keys(REFERENCE_LEGACY_SLUGS)) routes.set(legacy, routes.get(REFERENCE_SLUG));
  const examples = join(APP_ROOT, "examples");
  for (const area of readdirSync(examples).filter((a) => NUMBERED.test(a)))
    for (const ex of readdirSync(join(examples, area)).filter((e) => NUMBERED.test(e))) routes.set(ex.replace(NUMBERED, "$2"), undefined);
  return routes;
}

/**
 * Links into the examples app and paths of it, in Alto's code outside it (workers/, packages/, the other apps/): a
 * #/<slug> link to a page the app has (a Docs page's heading, when one is named), and an apps/examples/… path that is
 * on disk. A page or file deleted with its links left behind opens something else, or nothing.
 */
function checkGalleryLinks(): string[] {
  const routes = galleryRoutes();
  const broken: string[] = [];
  // Its own README too: it names the app's routes in backticks (`#/hello`).
  const readme = join(APP_ROOT, "README.md");
  const files = [...["workers", "packages", "apps"].flatMap((d) => walkFiles(d, /\.(tsx?|mjs|md)$/)).filter((f) => !f.startsWith(APP_ROOT + "/")), readme];
  for (const file of files) {
    const rel = relative(REPO_ROOT, file);
    const text = readFileSync(file, "utf8");
    if (!/examples|gallery/.test(text)) continue;
    // The gallery named in any form before the route: its DID (…:apps:examples) or the
    // words "<gallery's DID>"; in its README, a route alone in backticks.
    const at = file === readme ? /`#\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?/g : /(?:apps:examples|<gallery(?:'s)? DID>)#\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?/g;
    for (const m of text.matchAll(at)) {
      if (!routes.has(m[1])) broken.push(`${rel}: links to #/${m[1]}, which is no page of the examples app`);
      else if (m[2] && routes.get(m[1]) && !routes.get(m[1])!.has(m[2])) broken.push(`${rel}: links to #/${m[1]}/${m[2]}, which is no heading of that page`);
    }
    // A build's output (dist*/) is there only once it is built.
    for (const m of text.matchAll(/\bapps\/examples\/(?!dist)[\w./-]*[\w-]/g)) if (!existsSync(resolve(REPO_ROOT, m[0]))) broken.push(`${rel}: cites ${m[0]}, which isn't there`);
  }
  return broken;
}

function compareSet(actual: Iterable<string>, documented: ReadonlySet<string>) {
  const actualSet = new Set(actual);
  const covered = [...actualSet].filter((x) => documented.has(x)).sort();
  const undocumented = [...actualSet].filter((x) => !documented.has(x)).sort();
  const stale = [...documented].filter((x) => !actualSet.has(x)).sort();
  return { covered, undocumented, stale, total: actualSet.size };
}

/** The protocol's names in the code against those on the two pages. */
function protocolDrift() {
  const codeMessages = extractWireMessages();
  const frameDocs = readMarkdownFile(FRAME_PAGE);
  const shimDocs = readMarkdownFile(SANDBOX_PAGE);
  const frameMessages = extractBackticked(frameDocs, WIRE_RE);
  const shimMessages = extractBackticked(shimDocs, WIRE_RE);
  return {
    codeMessages,
    frameMessages,
    shimMessages,
    messages: compareSet(codeMessages.keys(), new Set([...frameMessages, ...shimMessages])),
    endpoints: compareSet(extractSandboxEndpoints(), extractBackticked(shimDocs, ENDPOINT_RE)),
  };
}

/**
 * The page a message belongs on, by who sends or hears it: the sandbox's own (its boot page, service worker, companion)
 * on Web Sandbox; what an app's page and its parent say, which the SDK or the page's script (inject.ts, in-use.ts) names
 * alone, on Frame messages.
 */
const pageFor = (sources: string[]) =>
  !sources.some((f) => f.startsWith("packages/sdk/")) && sources.some((f) => /^workers\/sandbox\/src\/(?!inject\.ts|in-use\.ts)/.test(f)) ? SANDBOX_PAGE : FRAME_PAGE;

/**
 * What a push says of the protocol's reference: a line for each name it lacks, or still has, when the push touches what
 * they are read from. Notes: they hold nothing up. pnpm land shows a "pre-push: note:" line after a push that went through.
 */
function noteProtocol(from: string, to: string): void {
  const note = (text: string) => console.error(`pre-push: note: ${text}`);
  const read = [...PROTOCOL_FILES, ...[FRAME_PAGE, SANDBOX_PAGE, import.meta.filename].map((f) => relative(REPO_ROOT, f))];
  // Not 0: they differ, or git doesn't know one of the two.
  if (spawnSync("git", ["diff", "--quiet", from, to, "--", ...read], { cwd: REPO_ROOT }).status === 0) return;
  try {
    const { codeMessages, frameMessages, messages, endpoints } = protocolDrift();
    const page = (file: string) => relative(REPO_ROOT, file);
    for (const m of messages.undocumented) note(`the reference lacks ${m} (${codeMessages.get(m)!.join(", ")}). It belongs in ${page(pageFor(codeMessages.get(m)!))}.`);
    for (const e of endpoints.undocumented) note(`the reference lacks ${e} (workers/sandbox/src/config.ts). It belongs in ${page(SANDBOX_PAGE)}.`);
    for (const m of messages.stale) note(`${page(frameMessages.has(m) ? FRAME_PAGE : SANDBOX_PAGE)} still names ${m}, which this check no longer finds in the code. Look before taking it out.`);
    for (const e of endpoints.stale) note(`${page(SANDBOX_PAGE)} still names ${e}, which this check no longer finds in the code. Look before taking it out.`);
  } catch (e) {
    note(`the protocol's reference couldn't be checked: ${String(e).split("\n", 1)[0]}`);
  }
}

function countPackageExports(pkgDir: string, docDir: string) {
  const { exports } = packageExports(resolve(REPO_ROOT, pkgDir));
  const all = [...new Set(Object.values(exports).flat())].sort();
  const docs = readMarkdownDir(join(API_DIR, docDir));
  const documented = extractBackticked(docs, /^[A-Za-z_$][A-Za-z0-9_$]*$/);
  const covered = all.filter((n) => documented.has(n));
  return { status: docs.length ? "documented" : "planned", covered: covered.length, total: all.length, undocumented: all.filter((n) => !documented.has(n)) };
}

function main() {
  const push = process.argv.indexOf("--push");
  if (push > 0) {
    noteProtocol(process.argv[push + 1], process.argv[push + 2]);
    const broken = checkGalleryLinks();
    for (const b of broken) console.error(`api-coverage: ${b}`);
    if (broken.length) process.exit(1);
    return;
  }
  const asJson = process.argv.includes("--json");
  const { codeMessages, frameMessages, shimMessages, messages, endpoints } = protocolDrift();
  const brokenLinks = checkGalleryLinks();

  const appSdk = countPackageExports("packages/sdk", "03-app-sdk");
  const shellApi = countPackageExports("packages/shell", "04-shell-api");
  const cliDocs = readMarkdownDir(join(API_DIR, "05-cli"));

  const ok =
    messages.undocumented.length === 0 &&
    messages.stale.length === 0 &&
    endpoints.undocumented.length === 0 &&
    endpoints.stale.length === 0 &&
    appSdk.undocumented.length === 0 &&
    shellApi.undocumented.length === 0 &&
    brokenLinks.length === 0;

  const report = {
    ok,
    surfaces: {
      frameProtocol: {
        status: "documented",
        messages: [...frameMessages].filter((m) => codeMessages.has(m)).length,
      },
      webSandboxShim: {
        status: "documented",
        messages: [...shimMessages].filter((m) => codeMessages.has(m)).length,
        endpoints: {
          covered: endpoints.covered.length,
          total: endpoints.total,
          undocumented: endpoints.undocumented,
          stale: endpoints.stale,
        },
      },
      wireTotal: {
        covered: messages.covered.length,
        total: messages.total,
        undocumented: messages.undocumented.map((name) => ({ name, sources: codeMessages.get(name) ?? [] })),
        stale: messages.stale,
      },
      appSdk,
      shellApi,
      cli: { status: cliDocs.length ? "documented" : "planned" },
    },
    brokenLinks,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exit(1);
    return;
  }

  const pct = (c: number, t: number) => (t ? `${Math.round((100 * c) / t)}%` : "100%");
  console.log(`Frame Protocol + Web Sandbox:`);
  console.log(`  identifiers:     ${messages.covered.length}/${messages.total} (${pct(messages.covered.length, messages.total)})`);
  console.log(`    Frame Protocol: ${report.surfaces.frameProtocol.messages} identifiers`);
  console.log(`    Web Sandbox:    ${report.surfaces.webSandboxShim.messages} identifiers`);
  console.log(`  sandbox paths:   ${endpoints.covered.length}/${endpoints.total} (${pct(endpoints.covered.length, endpoints.total)})`);
  if (messages.undocumented.length) {
    console.error(`  undocumented identifiers:`);
    for (const m of messages.undocumented) console.error(`    - ${m} (${(codeMessages.get(m) ?? []).join(", ")})`);
  }
  if (messages.stale.length) console.error(`  stale identifiers in docs: ${messages.stale.join(", ")}`);
  if (endpoints.undocumented.length) console.error(`  undocumented endpoints: ${endpoints.undocumented.join(", ")}`);
  if (endpoints.stale.length) console.error(`  stale endpoints in docs: ${endpoints.stale.join(", ")}`);
  if (brokenLinks.length) {
    console.error(`Broken links into the examples app:`);
    for (const b of brokenLinks) console.error(`  - ${b}`);
  }
  console.log(`\nDeveloper reference:`);
  console.log(`  App SDK (@alto-os/sdk):   ${appSdk.covered}/${appSdk.total} exports (${appSdk.status})`);
  console.log(`  Shell API (@alto-os/shell): ${shellApi.covered}/${shellApi.total} exports (${shellApi.status})`);
  for (const n of [...appSdk.undocumented, ...shellApi.undocumented]) console.error(`    - ${n} is exported and in no page of the reference`);
  console.log(`  CLI (alto):               ${cliDocs.length ? "documented" : "planned"}`);

  if (!ok) process.exit(1);
}

if (import.meta.main) main();
