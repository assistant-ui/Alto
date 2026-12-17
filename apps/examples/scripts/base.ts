// An example that an agent made from a base (Bakeoff's Start from: a folder of a public GitHub repository at a commit,
// then the example's prompt) keeps that base in base.json, beside its README: where it is, and, of the base's files,
// the text of each one the example's app/ changed. The gallery highlights exactly what the agent changed: a file the
// base doesn't have whole, a file it changed by its lines that differ from the base's (gallery/essentials.ts), and
// says what the example starts from.
//
//   node scripts/base.ts <example folder, relative to examples/: 01-packing/01-hello> <GitHub repository URL> <commit> [<folder in it>] [<ref>]
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const [folder, url, commit, path = "", ref] = process.argv.slice(2);
const repo = url && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1];
if (!folder || !repo || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
  console.error("Usage: node scripts/base.ts <example folder> <https://github.com/owner/repo> <40-character commit> [<folder in it>] [<ref>]");
  process.exit(1);
}

export interface Base {
  url: string;
  ref?: string;
  /** The folder in the repository the app starts from; "" for its root. */
  path: string;
  commit: string;
  /** Of the files the example's app/ has, each the base has too but different, by its path in app/: the base's text. */
  changed: Record<string, string>;
  /** The base's files the app has as they were. Any other file of the app is the agent's. */
  unchanged: string[];
  /** The base's files the app no longer has. */
  removed: string[];
}

const get = async (u: string) => {
  const res = await fetch(u);
  if (!res.ok) throw new Error(`${u}: ${res.status}`);
  return res;
};

const prefix = path ? `${path.replace(/^\/|\/$/g, "")}/` : "";
const { tree, truncated } = (await (await get(`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`)).json()) as {
  tree: { path: string; type: string }[];
  truncated: boolean;
};
if (truncated) throw new Error(`${repo}'s tree at ${commit} is too large for GitHub to list whole`);
const baseFiles = tree.filter((t) => t.type === "blob" && t.path.startsWith(prefix)).map((t) => t.path.slice(prefix.length));

const app = resolve(import.meta.dirname, "../examples", folder, "app");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.name === "node_modules" || e.name === "dist" ? [] : e.isDirectory() ? walk(join(dir, e.name)) : [relative(app, join(dir, e.name))],
  );
const appFiles = walk(app);

const changed: Record<string, string> = {};
const unchanged: string[] = [];
for (const file of appFiles.filter((f) => baseFiles.includes(f)).sort()) {
  const base = Buffer.from(await (await get(`https://raw.githubusercontent.com/${repo}/${commit}/${prefix}${file}`)).arrayBuffer());
  if (base.equals(readFileSync(join(app, file)))) unchanged.push(file);
  else changed[file] = base.toString("utf8");
}
const removed = baseFiles.filter((f) => !appFiles.includes(f)).sort();
const out: Base = { url, ...(ref && { ref }), path: prefix.replace(/\/$/, ""), commit, changed, unchanged, removed };
writeFileSync(resolve(app, "../base.json"), `${JSON.stringify(out, null, 2)}\n`);
console.log(`base.json: ${Object.keys(changed).length} changed, ${appFiles.filter((f) => !baseFiles.includes(f)).length} new, ${out.removed.length} removed.`);
