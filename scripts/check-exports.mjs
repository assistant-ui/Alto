#!/usr/bin/env node
// Each published package exports the names its public-exports.json approves, no more and no fewer. A published package is one under
// packages/ that isn't private and has an `exports` map (@alto-os/sdk and @alto-os/shell); its publishConfig.exports,
// when it has them, are what npm gets.
// Its public-exports.json holds, per entry of `exports`, the `approved` names: the names npm has (seeded from
// @assistant-ui/appos 0.0.2's tarball) and the changes since. A name added to or removed from an entry fails the check
// until the export is undone or that file says it. A new experimental name (an `unstable_` one, and the types it needs)
// goes straight into `approved` (Simon, Dec 31); any other change waits for Simon, and changing `approved` is his
// approval. A name waiting on a decision of his is listed under `pending`, by entry, with where he decides it: the
// check passes on it and lists it, and `--publish=<package dir>` (npm-publish.yml, one per package) refuses while
// that package has a pending name, and fails for a dir that is no published package. A pending name nothing exports
// fails.
//
// `approvedBy` holds, per entry, who decided, and names what was decided. An approved name that isn't `unstable_` must stand
// there: in a text that starts "Simon, <date>", or, for a type alone, in one that names the entry's `unstable_` name it
// is for. Nobody else's yes counts. `unrecorded` lists the names approved before this was checked (Jan 1, 2027), with no
// decision kept by name: it only gets shorter.
//
// Names are read from a commit's files (git), not the working tree, so pre-push checks what the push sends:
// each entry's declaration file (its `types` condition) is traced back to the source tsc emits it from
// (tsconfig.build.json's rootDir and outDir), and that source's export statements are read, `export *` followed.
//
//   node scripts/check-exports.mjs [<commit>]              every difference fails (pre-push)
//   node scripts/check-exports.mjs [<commit>] --publish=packages/shell   that package's pending names fail too
//                                                          (npm-publish.yml, per package)
import { execFileSync } from "node:child_process";
import { publishedExports } from "./checks/published-exports.mjs";
import { filesAt, readSources } from "./checks/commit-files.mjs";

/** The file of approved names, next to each published package's package.json. */
const APPROVED = "public-exports.json";

/**
 * How `entries` differ from a public-exports.json's names (`{ approved, pending }`), one line each: "<entry> added:
 * <name>", "<entry> removed: <name>", or "<entry> pending, not exported: <name>". A pending name isn't a difference.
 */
function differences(entries, { approved, pending = {} }) {
  const out = [];
  for (const key of [...new Set([...Object.keys(approved), ...Object.keys(pending), ...Object.keys(entries)])].sort()) {
    const now = new Set(entries[key] ?? []);
    const ok = new Set(approved[key] ?? []);
    const waiting = new Set(Object.keys(pending[key] ?? {}));
    for (const n of [...now].filter((n) => !ok.has(n) && !waiting.has(n)).sort()) out.push(`${key} added: ${n}`);
    for (const n of [...ok].filter((n) => !now.has(n)).sort()) out.push(`${key} removed: ${n}`);
    for (const n of [...waiting].filter((n) => !now.has(n)).sort()) out.push(`${key} pending, not exported: ${n}`);
  }
  return out;
}

/** The approved names that wait for Simon and whose approval by him isn't in `approvedBy`, and the `unrecorded` ones not approved. */
function undecided(types, { approved, approvedBy = {}, unrecorded = {} }) {
  const out = [];
  for (const [key, names] of Object.entries(approved)) {
    const by = approvedBy[key] ?? "";
    const said = new Set(by.match(/[\w$]+/g));
    const simon = /^Simon, [A-Z][a-z]{2} \d/.test(by);
    const experiment = names.some((n) => n.startsWith("unstable_") && said.has(n));
    for (const n of names) {
      if (n.startsWith("unstable_") || unrecorded[key]?.includes(n)) continue;
      if (!said.has(n) || !(simon || (experiment && types[key]?.has(n)))) out.push(`${key} ${n}`);
    }
  }
  for (const [key, names] of Object.entries(unrecorded)) for (const n of names) if (!approved[key]?.includes(n)) out.push(`${key} ${n} (unrecorded, but not approved)`);
  return out;
}

/** A public-exports.json's pending names, one line each: "<entry> <name> (<where Simon decides it>)". */
function pendingNames({ pending = {} }) {
  return Object.entries(pending).flatMap(([key, names]) => Object.entries(names).map(([n, why]) => `${key} ${n} (${why})`));
}

/** A reader of the files at `commit`: the .ts, .tsx and .json files under packages/, read once. */
function gitReader(commit) {
  const files = filesAt(commit, ["packages"], 64 << 20);
  const sources = new Map(readSources(files, [...files.keys()].filter((f) => /\.(?:tsx?|json)$/.test(f)), 256 << 20));
  return {
    read: (path) => sources.get(path),
    packageDirs: [...sources.keys()].flatMap((f) => /^(packages\/[^/]+)\/package\.json$/.exec(f)?.[1] ?? []),
  };
}

/**
 * The check: each published package's differences at `commit` from the names in its file there. With `publish`, a
 * published package's dir, that package's pending names fail too, and a dir that is none fails. Returns the lines to
 * print and whether it failed.
 */
function check(commit, { publish } = {}) {
  const at = gitReader(commit);
  const lines = [];
  let failed = false;
  const packages = publishedExports(at.read, at.packageDirs);
  if (publish !== undefined && !packages.some((p) => p.dir === publish)) {
    failed = true;
    lines.push(`check-exports: --publish=${publish} names no published package (${packages.map((p) => p.dir).join(", ")}).`);
  }
  for (const { dir, name, entries, types } of packages) {
    const file = `${dir}/${APPROVED}`;
    const text = at.read(file);
    if (text === undefined) {
      failed = true;
      lines.push(`check-exports: ${name} has no ${file}, the list of its exported names Simon approved.`);
      continue;
    }
    const names = JSON.parse(text);
    const diff = differences(entries, names);
    const open = undecided(types, names);
    if (open.length) {
      failed = true;
      lines.push(`check-exports: ${file} approves names with no decision of Simon's in approvedBy:`, ...open.map((d) => `  ${d}`));
      lines.push("Put them under pending, with where Simon is asked, or record the decision (scripts/check-exports.mjs says how).");
    }
    const pending = pendingNames(names);
    const publishing = publish === dir;
    if (!diff.length) lines.push(`check-exports: ${name}'s exported names at ${commit} match ${file}${pending.length ? "'s approved and pending names" : ""}.`);
    if (pending.length) {
      if (publishing) failed = true;
      lines.push(`check-exports: ${name} exports names that wait on Simon (pending in ${file})${publishing ? ", so it can't be published yet" : ""}:`);
      lines.push(...pending.map((d) => `  ${d}`));
    }
    if (diff.length) {
      failed = true;
      lines.push(`check-exports: ${name}'s exported names at ${commit} differ from the approved names in ${file}:`);
      lines.push(...diff.map((d) => `  ${d}`));
      lines.push(
        `A new experimental name (unstable_…, and the types it needs) goes straight into ${file}'s approved names. ` +
          `Any other change: undo it, or put it to Simon, whose approval is recorded there. ` +
          `A name only this repo uses goes in a module no exports entry re-exports.`,
      );
    }
  }
  return { lines, failed };
}

const args = process.argv.slice(2);
const flag = args.find((a) => a.startsWith("--publish"));
if (flag && !flag.startsWith("--publish=")) throw new Error("--publish takes the package's dir: --publish=packages/<name>.");
const publish = flag?.slice("--publish=".length).replace(/\/$/, "");
const commit = args.find((a) => !a.startsWith("--publish")) ?? "HEAD";
const { lines, failed } = check(commit, { publish });
// It reads the commit, not the working tree: a change not committed yet isn't what it checked.
if (commit === "HEAD" && execFileSync("git", ["status", "--porcelain", "--", "packages"], { encoding: "utf8" }).trim())
  lines.push("check-exports: packages/ has changes not committed: this checked HEAD without them (commit, then run it again).");
(failed ? console.error : console.log)(lines.join("\n"));
process.exitCode = failed ? 1 : 0;
