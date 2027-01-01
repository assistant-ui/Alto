// Git bundles (gitformat-bundle): a header naming refs, then one packfile.
// `git bundle create repo.bundle --all` makes one; `git clone repo.bundle`
// reads one. Versions 2 and 3, SHA-1 only, complete bundles only (no
// prerequisite commits from another repository).
import git from "isomorphic-git";
import type { RepoFs } from "./fs";
import { targetOf } from "./links";
import { GITDIR, RefClash, validRef } from "./refs";
import { readTree } from "./tree";

interface BundleRepo {
  readonly fs: { promises: RepoFs["promises"]; flush(): Promise<void> };
  branches(): Promise<string[]>;
  refs(): Promise<readonly [string, string][]>;
  typeOf(oid: string): Promise<"blob" | "tree" | "commit" | "tag" | undefined>;
  readObject(oid: string): Promise<{ type: string; bytes: Uint8Array }>;
  readCommit(oid: string): Promise<{ commit: { tree: string; parent: string[] } }>;
  pack(oids: string[]): Promise<Uint8Array>;
  storePack(pack: Uint8Array): Promise<void>;
}

interface Bundle {
  /** [oid, ref name], in the bundle's order. */
  refs: [string, string][];
  pack: Uint8Array;
}

const NL = 0x0a;

/** A bundle's header (its start, up to and including the blank line that ends it): its refs, and where its pack starts. */
export function parseBundleHead(bytes: Uint8Array): { refs: [string, string][]; at: number } {
  const lines: string[] = [];
  let at = 0;
  for (;;) {
    const end = bytes.indexOf(NL, at);
    if (end < 0 || end - at > 1024) throw new Error("This isn't a git bundle.");
    const line = new TextDecoder().decode(bytes.subarray(at, end));
    at = end + 1;
    if (!line) break;
    lines.push(line);
  }
  const [sig, ...rest] = lines;
  if (sig !== "# v2 git bundle" && sig !== "# v3 git bundle") throw new Error("This isn't a git bundle.");
  const refs: [string, string][] = [];
  for (const line of rest) {
    if (line.startsWith("@")) {
      const format = /^@object-format=(.+)$/.exec(line)?.[1];
      if (format && format !== "sha1") throw new Error(`Bundles of ${format} repositories aren't supported.`);
      // A filtered bundle (--filter) leaves out objects its history needs.
      if (line.startsWith("@filter=")) throw new Error("This bundle leaves files out (made with --filter). Make it without one.");
    } else if (line.startsWith("-")) {
      throw new Error("This bundle needs commits it doesn't carry. Make it with --all.");
    } else {
      const m = /^([0-9a-f]{40}) (\S+)$/.exec(line);
      if (!m) throw new Error("This bundle's header can't be read.");
      refs.push([m[1], m[2]]);
    }
  }
  return { refs, at };
}

function parseBundle(bytes: Uint8Array): Bundle {
  const { refs, at } = parseBundleHead(bytes);
  const pack = bytes.subarray(at);
  if (pack.length < 32 || new TextDecoder().decode(pack.subarray(0, 4)) !== "PACK") throw new Error("This bundle has no packfile.");
  return { refs, pack };
}

/** A v2 bundle's header: the signature, one line per ref, then the blank line before the pack. */
export const bundleHead = (refs: readonly [string, string][]) => new TextEncoder().encode(`# v2 git bundle\n${refs.map(([oid, ref]) => `${oid} ${ref}\n`).join("")}\n`);

function buildBundle(refs: readonly [string, string][], pack: Uint8Array): Uint8Array {
  const head = bundleHead(refs);
  const out = new Uint8Array(head.length + pack.length);
  out.set(head);
  out.set(pack, head.length);
  return out;
}

/**
 * The whole repository as a git bundle (`git clone repo.bundle`); undefined while it has no commits. Made whole, for
 * a repository on this device; the server streams its bundle as it makes it.
 */
export async function exportBundle(repo: BundleRepo): Promise<Uint8Array | undefined> {
  const refs = await repo.refs();
  if (!refs.length) return undefined;
  const seen = new Set<string>();
  const walk = async (oid: string): Promise<void> => {
    if (seen.has(oid)) return;
    seen.add(oid);
    const { type, bytes } = await repo.readObject(oid);
    if (type === "commit") {
      const { commit } = await repo.readCommit(oid);
      await walk(commit.tree);
      for (const p of commit.parent) await walk(p);
    } else if (type === "tag") {
      const of = targetOf(bytes);
      if (!of) throw new Error("A tag of this repository is damaged.");
      await walk(of);
    } else if (type === "tree") {
      for (const e of readTree(bytes)) {
        if (e.type === "tree") await walk(e.oid);
        else if (e.type === "blob") seen.add(e.oid);
      }
    }
  };
  for (const [oid] of refs) await walk(oid);
  return buildBundle(refs, await repo.pack([...seen]));
}

/** Which of `wanted` the history of `tips` holds (their commits and their parents', tags followed); stops once all are found. */
export async function reachedFrom(repo: Pick<BundleRepo, "typeOf" | "readCommit" | "readObject">, tips: string[], wanted: string[]): Promise<Set<string>> {
  const want = new Set(wanted);
  const found = new Set<string>();
  if (!want.size) return found;
  const seen = new Set<string>();
  const stack = [...tips];
  while (stack.length && found.size < want.size) {
    const oid = stack.pop()!;
    if (seen.has(oid)) continue;
    seen.add(oid);
    if (want.has(oid)) found.add(oid);
    const type = await repo.typeOf(oid);
    if (type === "commit") stack.push(...((await repo.readCommit(oid).catch(() => undefined))?.commit.parent ?? []));
    else if (type === "tag") {
      const of = targetOf((await repo.readObject(oid)).bytes);
      if (of) stack.push(of);
    }
  }
  return found;
}

/** Fills an empty repository from a git bundle (`git bundle create x.bundle --all`): its branches, tags and history. */
export async function importBundle(repo: BundleRepo, bytes: Uint8Array): Promise<void> {
  const { refs, pack } = parseBundle(bytes);
  await fillFromBundle(repo, refs, () => repo.storePack(pack));
}

/**
 * Fills an empty repository from a bundle whose header gave `refs`: `store` takes its pack in (storePack, or a
 * server's from where its upload is), then the refs are written.
 */
export async function fillFromBundle(repo: BundleRepo, refs: [string, string][], store: () => Promise<unknown>): Promise<void> {
  if ((await repo.branches()).length || (await git.listTags({ fs: repo.fs, gitdir: GITDIR })).length) throw new Error("Bundles go into a new, empty repository.");
  const kept = refs.filter(([, r]) => r.startsWith("refs/heads/") || r.startsWith("refs/tags/"));
  // A clone's other branches are only under refs/remotes/<remote>/: each becomes a branch of its name, unless the
  // bundle has one by that name. And a HEAD on a commit no branch is at (a detached checkout) gets a branch, so
  // neither its commits nor the checkout git clone would give are lost.
  // One of a clone's remote branches that is a kept ref's folder, or has one as its folder, doesn't take its name: the
  // bundle's own branches and tags come first, and both can't be refs. Its commit is kept under another name when
  // nothing else reaches it.
  const named = new Set(kept.map(([, r]) => r));
  /** Remote branches left out for a name taken: kept under another name below, when nothing kept reaches them. */
  const aside: [string, string, string][] = [];
  for (const [oid, r] of refs) {
    const [, remote, name] = /^refs\/remotes\/([^/]+)\/(.+)$/.exec(r) ?? [];
    if (!remote || !name || name === "HEAD") continue;
    if (named.has(`refs/heads/${name}`) || folderClash(`refs/heads/${name}`, named)) {
      aside.push([oid, remote, name]);
      continue;
    }
    named.add(`refs/heads/${name}`);
    kept.push([oid, `refs/heads/${name}`]);
  }
  const head = refs.find(([, r]) => r === "HEAD")?.[0];
  if (head && !kept.some(([oid, r]) => oid === head && r.startsWith("refs/heads/"))) {
    const name = `refs/heads/detached-${head.slice(0, 7)}`;
    if (!named.has(name)) kept.push([head, name]);
  }
  const branches = kept.filter(([, r]) => r.startsWith("refs/heads/")).map(([oid, r]) => [oid, r.slice(11)] as const);
  if (!branches.length) throw new Error("This bundle has no branches.");
  // Every ref checked before any is written, so a bad bundle leaves no refs (a ref git refuses, one above or below
  // another, or one naming an object its pack lacks): only its pack, which nothing reaches.
  for (const [, ref] of kept) if (!validRef(ref)) throw new Error(`The bundle names a ref git refuses: ${ref}.`);
  // A ref above another is one of its folders: each ref's folders looked up in the set of names (not a sort: a-b
  // sorts between a and a/b).
  const names = new Set(kept.map(([, r]) => r));
  for (const name of names) if (aboveIn(name, names)) throw new RefClash(name);
  await store();
  for (const [oid, ref] of kept) {
    const type = await repo.typeOf(oid);
    if (!type) throw new Error(`The bundle's ${ref} names ${oid.slice(0, 7)}, which its pack lacks.`);
    if (ref.startsWith("refs/heads/") && type !== "commit") throw new Error(`The bundle's branch ${ref.slice(11)} names a ${type}, not a commit.`);
  }
  // A fetched commit only a left-out remote branch names (a fetch not merged into the branch of that name) would be
  // lost: it becomes a branch of its own, <remote>-<name>, or with its folders flattened (<remote>-a-b for a/b) when a
  // branch is one of those folders.
  const reached = await reachedFrom(
    repo,
    kept.map(([oid]) => oid),
    aside.map(([oid]) => oid),
  );
  for (const [oid, remote, name] of aside) {
    if (reached.has(oid) || (await repo.typeOf(oid)) !== "commit") continue;
    reached.add(oid);
    const stems = [`refs/heads/${remote}-${name}`, `refs/heads/${remote}-${name.replaceAll("/", "-")}`];
    const ref = stems.flatMap((stem) => Array.from({ length: 99 }, (_, n) => (n ? `${stem}-${n + 1}` : stem))).find((r) => validRef(r) && !names.has(r) && !folderClash(r, names));
    if (!ref) throw new Error(`No branch name is free for ${remote}/${name}, whose commits nothing else in the bundle reaches.`);
    names.add(ref);
    kept.push([oid, ref]);
  }
  for (const [oid, ref] of kept) await git.writeRef({ fs: repo.fs, gitdir: GITDIR, ref, value: oid, force: true });
  const pick =
    branches.find(([oid, b]) => oid === head && (b === "main" || b === "master")) ??
    branches.find(([oid]) => oid === head) ??
    branches.find(([, b]) => b === "main" || b === "master") ??
    branches[0];
  await git.writeRef({ fs: repo.fs, gitdir: GITDIR, ref: "HEAD", value: `refs/heads/${pick[1]}`, symbolic: true, force: true });
  await repo.fs.flush();
}

/** Whether one of `ref`'s folders (refs/heads/a of refs/heads/a/b) is a ref in `names`. */
function aboveIn(ref: string, names: ReadonlySet<string>): boolean {
  const parts = ref.split("/");
  for (let i = 3; i < parts.length; i++) if (names.has(parts.slice(0, i).join("/"))) return true;
  return false;
}

/** Whether `ref` can't sit beside `names`: one of its folders is one of them, or it is one of theirs. */
function folderClash(ref: string, names: ReadonlySet<string>): boolean {
  if (aboveIn(ref, names)) return true;
  for (const n of names) if (n.startsWith(`${ref}/`)) return true;
  return false;
}
