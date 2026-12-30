/**
 * Fetches a pull request from GitHub and lays it out as files for the agent's virtual filesystem.
 * Runs on fetch only, so Node and Workers share it.
 */
import { originalOf } from "./rewrite.js";

export type PrRef = { owner: string; repo: string; pr: number };
export type PrFiles = Record<string, string>;
export type PrMeta = { title: string; headSha: string; url: string };

const API = "https://api.github.com";
const MAX_FILE_BYTES = 400_000;

/** Lockfiles, snapshots and other generated output: listed by name only, never mounted. */
export function isGenerated(path: string): boolean {
  const base = path.split("/").pop() ?? path;
  return (
    /(^|-)lock\.(json|ya?ml)$/.test(base) || // pnpm-lock.yaml, package-lock.json
    /\.lockb?$/.test(base) || // uv.lock, Cargo.lock, poetry.lock, yarn.lock, bun.lockb, Gemfile.lock
    ["go.sum", "npm-shrinkwrap.json", "Package.resolved", "composer.lock", "mix.lock", "flake.lock"].includes(base) ||
    /\.snap$/.test(base) ||
    /(^|\/)__snapshots__\//.test(path) ||
    /\.min\.(js|css)$/.test(base) ||
    /(^|\/)(dist|build|vendor|generated)\//.test(path) ||
    /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|otf|mp4|mov|pdf|zip|gz|wasm)$/i.test(base)
  );
}

export function parsePrRef(input: string): PrRef {
  const m =
    input.match(/^([\w.-]+)\/([\w.-]+)#(\d+)$/) ??
    input.match(/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/) ??
    input.match(/^([\w.-]+)\/([\w.-]+)\/(\d+)$/);
  if (!m) throw new Error(`Not a PR reference: ${input} (want owner/repo#123)`);
  return { owner: m[1]!, repo: m[2]!, pr: Number(m[3]) };
}

function client(token: string, signal?: AbortSignal) {
  const headers = {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "pr-summary",
    "x-github-api-version": "2022-11-28",
  };
  /** A rate limit is temporary, as a 429, a 403 or GraphQL's 200: said apart from a 4xx about the file itself. */
  const limited = (res: Response, text: string) => res.status === 429 || ([200, 403].includes(res.status) && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(text)));
  async function get<T>(path: string, accept?: string): Promise<T> {
    // Calls through Alto can finish after Stop. Don't start another page or batch with their result.
    signal?.throwIfAborted();
    const res = await fetch(path.startsWith("http") ? path : API + path, { signal, headers: accept ? { ...headers, accept } : headers });
    if (!res.ok) {
      const text = (await res.text()).slice(0, 200);
      if (limited(res, text)) {
        throw new Error(`GitHub rate limit (${res.status}) for ${path}: ${text}`);
      }
      throw new Error(`GitHub ${res.status} for ${path}: ${text}`);
    }
    return (accept?.includes("raw") ? await res.text() : await res.json()) as T;
  }
  /** Every page, up to 30 of 100: the most GitHub lists of a PR's files (3,000). */
  async function all<T>(path: string): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= 30; page++) {
      const batch = await get<T[]>(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
      out.push(...batch);
      if (batch.length < 100) break;
    }
    return out;
  }
  async function graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    signal?.throwIfAborted();
    const res = await fetch(`${API}/graphql`, { method: "POST", signal, headers, body: JSON.stringify({ query, variables }) });
    const text = await res.text();
    let body: { data?: T; errors?: { message: string }[]; message?: string } = {};
    try {
      body = JSON.parse(text);
    } catch {
      // A page of HTML, or nothing: the status is all it says.
    }
    // GraphQL can return errors alongside partial data.
    if (!res.ok || body.errors || !body.data) {
      const said = (body.errors?.map((e) => e.message).join(" ") ?? body.message ?? "").slice(0, 200);
      if (limited(res, said || text)) throw new Error(`GitHub rate limit (${res.status}) for /graphql: ${said}`);
      throw new Error(`GitHub couldn't read the issues this pull request closes (HTTP ${res.status})${said && `: ${said}`}`);
    }
    return body.data;
  }
  return { get, all, graphql };
}

type User = { login: string } | null;
type PullFile = { filename: string; status: string; additions: number; deletions: number; patch?: string; previous_filename?: string };

/** Drops HTML comments, badges and images that bots wrap their text in. */
export const clean = (text: string | null | undefined) =>
  (text ?? "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?(picture|source|img)[^>]*>/g, "")
    .replace(/<a [^>]*>\s*<\/a>/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const who = (u: User) => (u ? `@${u.login}` : "@ghost");

/** `read`: when the read that returned began (a read started over after the PR changed is a later one). */
export async function fetchPr(ref: PrRef, token: string, signal?: AbortSignal, tries = 3): Promise<{ files: PrFiles; meta: PrMeta; read: number }> {
  const read = Date.now();
  const gh = client(token, signal);
  const base = `/repos/${ref.owner}/${ref.repo}`;
  const pr = await gh.get<{
    title: string;
    body: string | null;
    user: User;
    state: string;
    merged_at: string | null;
    html_url: string;
    labels: { name: string }[];
    base: { ref: string };
    head: { ref: string; sha: string };
    additions: number;
    deletions: number;
    changed_files: number;
  }>(`${base}/pulls/${ref.pr}`);

  const [pullFiles, commits, linked] = await Promise.all([
    gh.all<PullFile>(`${base}/pulls/${ref.pr}/files`),
    gh.all<{ sha: string; commit: { message: string; author: { name: string } | null } }>(`${base}/pulls/${ref.pr}/commits`),
    gh
      .graphql<{ repository: { pullRequest: { closingIssuesReferences: { nodes: { number: number; title: string; body: string; url: string; repository: { nameWithOwner: string } }[] } } } }>(
        `query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){closingIssuesReferences(first:10){nodes{number title body url repository{nameWithOwner}}}}}}`,
        { o: ref.owner, r: ref.repo, n: ref.pr },
      )
      .then((d) => d.repository.pullRequest.closingIssuesReferences.nodes),
  ]);
  const files: PrFiles = {};
  const state = pr.merged_at ? "merged" : pr.state;

  files["/pr/description.md"] = [
    `# ${pr.title}`,
    "",
    `${ref.owner}/${ref.repo}#${ref.pr} by ${who(pr.user)}, ${state}. ${pr.head.ref} → ${pr.base.ref}. +${pr.additions} −${pr.deletions} in ${pr.changed_files} files.`,
    pr.labels.length ? `Labels: ${pr.labels.map((l) => l.name).join(", ")}` : "",
    "",
    // A body we rewrote is read as its author wrote it, not as our own summary.
    clean(originalOf(pr.body ?? "")) || "(no description)",
    "",
  ].join("\n");

  const generated = pullFiles.filter((f) => isGenerated(f.filename));
  const source = pullFiles.filter((f) => !isGenerated(f.filename));
  const line = (f: PullFile) => `${f.status.padEnd(8)} +${f.additions} -${f.deletions}\t${f.previous_filename ? `${f.previous_filename} → ` : ""}${f.filename}`;
  // GitHub lists at most 3,000 of a PR's files: say so when some are missing, rather than let the list pass as whole.
  const missing = pr.changed_files - pullFiles.length;
  files["/pr/files.txt"] =
    source.map(line).join("\n") + "\n" + (missing > 0 ? `… and ${missing} more changed files GitHub doesn't list (no patch or contents for them here).\n` : "");
  if (generated.length) files["/pr/generated.txt"] = generated.map((f) => f.filename).join("\n") + "\n";

  files["/pr/commits.txt"] = commits.map((c) => `${c.sha.slice(0, 7)} ${c.commit.message.split("\n")[0]}`).join("\n") + "\n";

  for (const f of source) {
    files[`/pr/diff/${f.filename}.patch`] = f.patch ?? "(GitHub did not return a patch: file too large or binary)\n";
    if (f.filename.startsWith("api-surface/")) files[`/pr/api-surface/${f.filename.slice("api-surface/".length)}.patch`] = f.patch ?? "";
  }

  // Full post-change contents of every touched, non-generated file, fetched at the head commit from the base repo
  // (PR commits are reachable there even when the fork is gone).
  const live = source.filter((f) => f.status !== "removed");
  for (let i = 0; i < live.length; i += 8) {
    await Promise.all(
      live.slice(i, i + 8).map(async (f) => {
        try {
          const text = await gh.get<string>(`${base}/contents/${f.filename.split("/").map(encodeURIComponent).join("/")}?ref=${pr.head.sha}`, "application/vnd.github.raw+json");
          if (text.length <= MAX_FILE_BYTES) files[`/pr/after/${f.filename}`] = text;
          else files[`/pr/after/${f.filename}`] = text.slice(0, MAX_FILE_BYTES) + `\n… (truncated at ${MAX_FILE_BYTES} bytes)\n`;
        } catch (e) {
          signal?.throwIfAborted();
          // Submodules, symlinks and the like answer 4xx: the patch is enough. Anything else (5xx, a lost connection,
          // a rate limit) fails the read, rather than let a summary pass as made from the whole file.
          if (!/^GitHub 4(?!29)\d\d /.test(e instanceof Error ? e.message : "")) throw e;
        }
      }),
    );
  }

  // The summary is based on the PR content, not the conversation: comments and reviews are not read.
  // An issue in another repository is named with it, so two issues with one number both arrive.
  const here = `${ref.owner}/${ref.repo}`.toLowerCase();
  for (const issue of linked) {
    const name = issue.repository.nameWithOwner.toLowerCase() === here ? `${issue.number}` : `${issue.repository.nameWithOwner}-${issue.number}`;
    files[`/pr/issues/${name}.md`] = `# ${issue.title}\n\n${issue.repository.nameWithOwner}#${issue.number}\n\n${clean(issue.body) || "(no body)"}\n`;
  }

  files["/pr/README"] = [
    `${ref.owner}/${ref.repo}#${ref.pr}, mounted read-only.`,
    "",
    "description.md      title, author, branch, size, PR body",
    "files.txt           status +adds -dels path, one line per touched file",
    "commits.txt         one line per commit",
    "diff/<path>.patch   the patch of each touched file",
    "after/<path>        the full file after the change (deleted files have none)",
    linked.length ? "issues/<n>.md       issues this PR closes (another repo's as <owner>/<repo>-<n>.md)" : "",
    source.some((f) => f.filename.startsWith("api-surface/"))
      ? "api-surface/*.patch the repo's public API snapshot diffs (exported signatures, before → after)"
      : "",
    generated.length ? "generated.txt       lockfiles and generated files the PR touches (names only, not mounted)" : "",
  ]
    .filter((l, i) => i < 2 || l)
    .join("\n") + "\n";

  // The lists come from the live PR and the contents from the head first read: a push in between mixes two revisions,
  // as does a new target branch, so the read starts over until both held still through it.
  const after = await gh.get<{ head: { sha: string }; base: { ref: string } }>(`${base}/pulls/${ref.pr}`);
  if (after.head.sha !== pr.head.sha || after.base.ref !== pr.base.ref) {
    if (tries <= 1) throw new Error(`${ref.owner}/${ref.repo}#${ref.pr} kept changing while it was read. Try again in a moment.`);
    return fetchPr(ref, token, signal, tries - 1);
  }
  return { files, meta: { title: pr.title, headSha: pr.head.sha, url: pr.html_url }, read };
}
