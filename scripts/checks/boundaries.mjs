import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path/posix";
import { parseSync } from "vite";

const ref = process.argv[2] ?? "HEAD";
const kit = "packages/ui/src/kit";
const protocol = "packages/protocol/src";
const cloud = "workers/cloud";
const dashboard = "workers/dashboard";
const appModule = /^apps\/([^/]+)\/(src|backend|shared)(?:\/|$)/;

function targetOf(file, spec) {
  const [path] = spec.split(/[?#]/);
  if (path === "alto-ui/kit") return kit;
  if (file.startsWith("apps/riff/")) {
    if (path.startsWith("@/")) return join("apps/riff/src", path.slice(2));
    if (path.startsWith("@shared/")) return join("apps/riff/shared", path.slice(8));
  }
  if (path.startsWith(".")) return join(dirname(file), path);
}

function violation(file, spec) {
  const target = targetOf(file, spec)?.replace(/\.[cm]?[jt]sx?$/, "");
  if (file.startsWith(protocol + "/")) {
    const consumer = /^(?:apps|workers|scripts|packages\/(?:sdk|host|host-kit|altod|ui))\//;
    if (consumer.test(target) || /^(?:@alto-os\/(?:sdk|host)|alto-ui|altod)(?:\/|$)/.test(spec)) return "Keep protocols independent of their consumers.";
  }
  if (!target) return;
  const [, app, area] = appModule.exec(file) ?? [];
  if (app) {
    const [, other, side] = appModule.exec(target) ?? [];
    if (other === app && side !== "shared" && side !== area) return `Move shared logic into apps/${app}/shared/ or use a type import.`;
  }
  if (file.startsWith(kit + "/") && (target === kit || target === kit + "/index")) return "Import the component from its implementation.";
  if (file.startsWith(cloud + "/") && target === cloud + "/worker") return "Import the service directly instead of the Worker entry.";
}

function* dependencies(file, source, staticOnly = false) {
  const { module, errors } = parseSync(file, source);
  if (errors.length) throw new Error(file + ": " + errors[0].message);
  for (const { entries, moduleRequest, start } of module.staticImports) {
    const typeOnly = entries.length ? entries.every((e) => e.isType) : /^import\s+type\b/.test(source.slice(start, moduleRequest.start));
    if (typeOnly) continue;
    yield moduleRequest.value;
  }
  for (const { entries } of module.staticExports) {
    for (const entry of entries) if (entry.moduleRequest && !entry.isType) yield entry.moduleRequest.value;
  }
  if (staticOnly) return;
  for (const { moduleRequest } of module.dynamicImports) {
    const name = source.slice(moduleRequest.start, moduleRequest.end);
    if (/^(['"`])[^'"`]+\1$/.test(name) && !name.includes("${")) yield name.slice(1, -1);
  }
}

// Read the pushed blobs in one process, including when the working tree is ahead of the push.
const tree = execFileSync("git", ["ls-tree", "-rz", ref, "--", "apps", protocol, kit, cloud, dashboard], { encoding: "utf8", maxBuffer: 8 << 20 });
const files = [];
for (const row of tree.split("\0")) {
  const tab = row.indexOf("\t");
  const file = row.slice(tab + 1);
  if (!/\.[cm]?[jt]sx?$/.test(file) || /\.d\.[cm]?ts$/.test(file)) continue;
  if (file.startsWith("apps/") && !appModule.test(file)) continue;
  files.push({ file, id: row.slice(0, tab).split(" ")[2] });
}
const blobs = execFileSync("git", ["cat-file", "--batch"], { input: files.map((e) => e.id + "\n").join(""), maxBuffer: 64 << 20 });
const imports = new Map();
let offset = 0;
for (const { file, id } of files) {
  const start = blobs.indexOf(10, offset) + 1;
  const [hash, type, size] = blobs.toString("ascii", offset, start - 1).split(" ");
  if (hash !== id || type !== "blob") throw new Error("Cannot read " + file);
  const source = blobs.toString("utf8", start, start + Number(size));
  offset = start + Number(size) + 1;
  if (file.startsWith(dashboard + "/")) {
    imports.set(file, new Set(dependencies(file, source, true)));
    continue;
  }
  for (const spec of new Set(dependencies(file, source))) {
    const reason = violation(file, spec);
    if (reason) {
      console.error(`${file} imports ${spec}. ${reason}`);
      process.exitCode = 1;
    }
  }
}

function dashboardTarget(file, spec) {
  if (!spec.startsWith(".") || spec.includes("?")) return;
  const path = join(dirname(file), spec);
  if (imports.has(path)) return path;
  const base = path.replace(/\.jsx?$/, "");
  for (const dir of [base, join(base, "index")]) {
    for (const ext of [".mjs", ".js", ".mts", ".ts", ".jsx", ".tsx"]) {
      if (imports.has(dir + ext)) return dir + ext;
    }
  }
}

const stack = new Set();
const visited = new Set();
function visit(file) {
  if (stack.has(file)) {
    const path = [...stack];
    console.error("Dashboard import cycle: " + [...path.slice(path.indexOf(file)), file].join(" -> "));
    process.exit(1);
  }
  if (visited.has(file)) return;
  visited.add(file);
  stack.add(file);
  for (const spec of imports.get(file)) {
    const target = dashboardTarget(file, spec);
    if (target) visit(target);
  }
  stack.delete(file);
}
// Visit readers first so their transitive dependencies are still isolated in the visited set.
for (const file of imports.keys()) {
  if (file.startsWith(dashboard + "/src/apps/bundles/")) visit(file);
}
for (const file of visited) {
  if (file.startsWith(dashboard + "/src/apps/install/")) {
    console.error(`Bundle readers must stay independent of installation. Found a runtime dependency on ${file}.`);
    process.exit(1);
  }
}
for (const file of imports.keys()) visit(file);
