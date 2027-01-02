// Bakeoff's words for times, runs and errors, which the run list, a run's page and its files share.
import { AGENTS, type Run, type RunBase } from "../shared/runs";

export const plural = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
export function took(from: number, to: number): string {
  const s = Math.round((to - from) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** Who made a run's files: its agent, or Craft Anything (which runs its own). */
export const makerOf = (run: Run) => (run.craft ? "Craft Anything" : AGENTS[run.agent]);
/** A web address's host (example.com), or the address as it is if it isn't one. */
export const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host : address);

/** What a run is, in a line: its prompt, or for a convert run, what it makes. */
export const titleOf = (run: Run) => (run.from === undefined ? run.prompt : `Make run ${run.from}'s output an Alto app${run.app ? `: ${run.app.name}` : ""}`);

/** A GitHub link to a branch, tag or commit of a repository, or a folder at one: its repository, ref and folder. */
const GITHUB_TREE = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/(?:tree|blob)\/([^/]+)(?:\/(.*?))?\/?$/;

/**
 * The base the composer's Start from box names, none if it's empty: a run ("run 12", "#12" or "12"), a GitHub link to a
 * branch or a folder (github.com/<owner>/<repo>/tree/<ref>/<folder>), or a git repository's https address (a bare
 * host is taken as https). Throws, saying why, for anything else.
 */
export function baseOfText(text: string): RunBase | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const run = /^(?:run\s*|#)?(\d+)$/i.exec(t);
  if (run) return { run: Number(run[1]) };
  // Without what a browser's address adds (?tab=readme-ov-file, #readme): git would ask the host for that page instead.
  const address = (/^[a-z][\w+.-]*:\/\//i.test(t) ? t : `https://${t}`).replace(/[?#].*$/, "");
  if (!address.startsWith("https://") || !URL.canParse(address)) throw new Error("Start from a git repository's https address, a GitHub folder's link or a run's number.");
  const tree = GITHUB_TREE.exec(address);
  if (tree) return { url: `https://github.com/${tree[1]}/${tree[2]}`, ref: tree[3]!, ...(tree[4] && { path: decodeURIComponent(tree[4]) }) };
  return { url: address.replace(/\/+$/, "") };
}

function treeLink(url: string, ref: string, path?: string): string {
  const folder = path ? `/${path.split("/").map(encodeURIComponent).join("/")}` : "";
  return `${url.replace(/\.git$/, "")}/tree/${ref}${folder}`;
}

/** A base as the Start from box writes it (baseOfText reads it back; a ref or folder outside GitHub it leaves out). */
export function baseText(base: RunBase): string {
  if ("run" in base) return `run ${base.run}`;
  const github = /^https:\/\/github\.com\/[^/]+\/[^/]+?(?:\.git)?$/.test(base.url);
  return github && (base.ref || base.path) ? treeLink(base.url, base.ref ?? "HEAD", base.path) : base.url;
}

/** Where a repository base can be seen: on GitHub, its folder at the commit fetched; elsewhere, its address. */
export function baseLink(base: Extract<RunBase, { url: string }>): string {
  const at = base.commit ?? base.ref;
  return /^https:\/\/github\.com\//.test(base.url) && at ? treeLink(base.url, at, base.path) : base.url;
}

/** A repository base in short: its host and path, its ref, its folder. */
export const baseName = (base: Extract<RunBase, { url: string }>) =>
  `${base.url.replace(/^https:\/\//, "").replace(/\.git$/, "")}${base.ref ? ` ${base.ref}` : ""}${base.path ? ` /${base.path}` : ""}`;
