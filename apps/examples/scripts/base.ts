// An example that an agent made from a base keeps that base in base.json, beside its README: where it is, and, of the
// base's files, the text of each one the example's app/ changed. The gallery highlights exactly what the agent
// changed: a file the base doesn't have whole, a file it changed by its lines that differ from the base's
// (gallery/essentials.ts), and says what the example starts from.
//
// A base is one of this gallery's own (bases/<name>/, which Bakeoff's runs start from as a run that wrote them), or a
// folder of a public GitHub repository at a commit (Bakeoff's Start from):
//
//   node scripts/base.ts <example folder, relative to examples/: 01-packing/01-hello> bases/<name>
//   node scripts/base.ts <example folder> <GitHub repository URL> <commit> [<folder in it>] [<ref>]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { LOCKFILE } from "./lockfile.ts";

export interface Base {
  /** A GitHub repository's; none for one of the gallery's own bases. */
  url?: string;
  ref?: string;
  commit?: string;
  /** The folder the app starts from: in the repository ("" for its root), or the gallery's own (bases/react-vite). */
  path: string;
  /** Of the files the example's app/ has, each the base has too but different, by its path in app/: the base's text. */
  changed: Record<string, string>;
  /** The base's files the app has as they were. Any other file of the app is the agent's. */
  unchanged: string[];
  /** The base's files the app no longer has. One it has under another path (an agent's `git mv index.html site/`)
   * isn't: it is in `changed` (its lines that differ highlighted) or `unchanged` by its new path. */
  removed: string[];
}

const root = resolve(import.meta.dirname, "..");
/**
 * What a fresh copy of a folder holds, as git lists it: the files it keeps or would keep, not what installs and builds
 * wrote (the folder's .gitignore files). The base's files and the app's are listed alike, so they can't disagree.
 */
const gitFiles = (dir: string): string[] =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: dir, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && existsSync(join(dir, f)));

const get = async (u: string) => {
  const res = await fetch(u);
  if (!res.ok) throw new Error(`${u}: ${res.status}`);
  return res;
};

/** Where the base is, its files' paths, and how to read one. */
async function baseOf(args: string[]): Promise<{ where: Pick<Base, "url" | "ref" | "commit" | "path">; files: string[]; read: (file: string) => Promise<Buffer> }> {
  const [first, commit, path = "", ref] = args;
  if (first && /^bases\/[\w-]+$/.test(first) && existsSync(join(root, first))) {
    const dir = join(root, first);
    // bakeoff.json is Bakeoff's (the base's setup commands, run before the agent starts), not the app's.
    return { where: { path: first }, files: gitFiles(dir).filter((f) => f !== "bakeoff.json"), read: async (f) => readFileSync(join(dir, f)) };
  }
  const repo = first && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(first)?.[1];
  if (!repo || !commit || !/^[0-9a-f]{40}$/.test(commit)) {
    console.error("Usage: node scripts/base.ts <example folder> bases/<name>\n       node scripts/base.ts <example folder> <https://github.com/owner/repo> <40-character commit> [<folder in it>] [<ref>]");
    process.exit(1);
  }
  const prefix = path ? `${path.replace(/^\/|\/$/g, "")}/` : "";
  const { tree, truncated } = (await (await get(`https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`)).json()) as {
    tree: { path: string; type: string }[];
    truncated: boolean;
  };
  if (truncated) throw new Error(`${repo}'s tree at ${commit} is too large for GitHub to list whole`);
  return {
    where: { url: first, ...(ref && { ref }), commit, path: prefix.replace(/\/$/, "") },
    files: tree.filter((t) => t.type === "blob" && t.path.startsWith(prefix)).map((t) => t.path.slice(prefix.length)),
    read: async (f) => Buffer.from(await (await get(`https://raw.githubusercontent.com/${repo}/${commit}/${prefix}${f}`)).arrayBuffer()),
  };
}

const [folder, ...rest] = process.argv.slice(2);
if (!folder) {
  console.error("Usage: node scripts/base.ts <example folder> bases/<name> | <GitHub repository URL> <commit> [<folder in it>] [<ref>]");
  process.exit(1);
}
const base = await baseOf(rest);
const app = join(root, "examples", folder, "app");
const appFiles = gitFiles(app);
const changed: Record<string, string> = {};
const unchanged: string[] = [];
for (const file of appFiles.filter((f) => base.files.includes(f) && !LOCKFILE.test(f)).sort()) {
  const text = await base.read(file);
  if (text.equals(readFileSync(join(app, file)))) unchanged.push(file);
  else changed[file] = text.toString("utf8");
}
let removed = base.files.filter((f) => !appFiles.includes(f) && !LOCKFILE.test(f)).sort();
// A base file gone from its path whose name a new file of the app has (one such file only) moved there: compared with
// it rather than counted new.
const moved: Record<string, string> = {};
for (const file of appFiles.filter((f) => !base.files.includes(f) && !LOCKFILE.test(f)).sort()) {
  const name = file.split("/").pop();
  const from = removed.filter((r) => r.split("/").pop() === name);
  if (from.length !== 1) continue;
  moved[file] = from[0]!;
  removed = removed.filter((r) => r !== from[0]);
  const text = await base.read(from[0]!);
  if (text.equals(readFileSync(join(app, file)))) unchanged.push(file);
  else changed[file] = text.toString("utf8");
}
unchanged.sort();
const out: Base = { ...base.where, changed, unchanged, removed };
writeFileSync(join(app, "../base.json"), `${JSON.stringify(out, null, 2)}\n`);
const added = appFiles.filter((f) => !base.files.includes(f) && !moved[f] && !LOCKFILE.test(f)).length;
console.log(`base.json: ${Object.keys(changed).length} changed, ${Object.keys(moved).length} moved, ${added} new, ${removed.length} removed.`);
