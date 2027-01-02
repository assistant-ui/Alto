// Which commit each published build of an app came from, and whose turn it is to release one: `pnpm app publish` asks
// here before it uploads. Without it a release that began on an older commit puts older code out as the newest build (Shortcuts'
// build 2, December 25).
//
// The record is a ref in this repository, refs/releases/<app>/<build>: an annotated tag on the build's commit, with who
// released it and when. Nothing of it is in the build. It is made just before the upload, by GitHub's call that only creates
// a ref (gh, signed in): of two releases at once one gets the number and the other stops, on whatever machines they run. A
// push wouldn't do: it moves a ref forward to a newer commit.
// A record is never changed or taken away. A refusal adds refs/releases/<app>/refused-<build> on the same commit:
// the next release takes the number after it without waiting. An upload without an answer holds its place for CLAIM_MS.
//
//   git ls-remote origin 'refs/releases/<app>/*'     an app's records
import { execFileSync } from "node:child_process";
import { hostname, userInfo } from "node:os";

/** How long a record with no build in the Store holds others up: after that its release has died. */
const CLAIM_MS = 15 * 60_000;

/**
 * Why a release doesn't go out. `why` is "older" when the Store has newer code already: nothing to do. "busy": another
 * release is under way, so try again later; the Board's script answers it with an exit code of its own
 * (assistant-ui/inbox apps/inbox/scripts/publish.mjs), app-publish.mjs exits 1 and its job tries again.
 */
export class NotReleased extends Error {
  constructor(message, why) {
    super(message);
    this.why = why;
  }
}

/** A refusal the Store answered, distinct from losing the connection during an upload. */
export class UploadRefused extends Error {}

/** The records of `app` and the commits whose uploads were refused. */
function records(git, app) {
  const found = new Map();
  const refused = new Map();
  for (const line of git("ls-remote", "origin", `refs/releases/${app}/*`).split("\n").filter(Boolean)) {
    const [sha, ref] = line.split("\t");
    const rejection = /\/refused-(\d+)$/.exec(ref);
    if (rejection) refused.set(Number(rejection[1]), sha);
    const [, build, peeled] = /\/(\d+)(\^\{\})?$/.exec(ref) ?? [];
    if (!build) continue;
    const record = found.get(Number(build)) ?? {};
    found.set(Number(build), peeled ? { ...record, commit: sha } : { commit: sha, ...record, tag: sha });
  }
  return { found, refused };
}

/**
 * Releases `app` from the commit checked out in `repo`, as the build after the Store's newest: `make(build)` makes
 * and signs it, and answers what uploads it. Refuses (NotReleased) a commit that isn't on main, and one older than the newest build's. `back`: go out all the
 * same, a way back on purpose; it lasts until the release job's next run, so a lasting one is a revert on main. `newest()`: the Store's newest build, 0 for none. Answers what the upload does.
 */
export async function releaseFrom({ repo, app, newest, back = false }, make) {
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  const succeeds = (...args) => {
    try {
      git(...args);
      return true;
    } catch {
      return false;
    }
  };
  if (git("status", "--porcelain")) throw new NotReleased("this checkout has changes that aren't committed, so no commit says what the build is made of. Commit them first.");
  const head = git("rev-parse", "HEAD");
  // Landing gives a commit a new name (pnpm land rebases, a pull request is squashed), so one released before it landed
  // would never be part of main, and every later release would be refused for want of it.
  git("fetch", "-q", "origin", "main");
  const main = git("rev-parse", "FETCH_HEAD");
  if (!succeeds("merge-base", "--is-ancestor", head, main))
    throw new NotReleased(
      `${head.slice(0, 9)} isn't on main. Land it first (pnpm land, or merge its pull request): the release job then releases it by itself within minutes. If it can't wait, or this is the app's first release, check out origin/main once it has landed and run this again.`,
    );
  const live = await newest();
  const { found: known, refused } = records(git, app);
  const last = known.get(live);
  if (live && !back) {
    if (last) {
      git("fetch", "-q", "origin", `refs/releases/${app}/${live}`);
      // Read as "older" below, a wrong record would end the app's releases without a word.
      if (!succeeds("merge-base", "--is-ancestor", last.commit, main))
        throw new NotReleased(`the record of build ${live}, the App Store's newest, names ${last.commit.slice(0, 9)}, which isn't on main. Correct refs/releases/${app}/${live}.`);
      if (!succeeds("merge-base", "--is-ancestor", last.commit, head))
        throw new NotReleased(`build ${live}, the App Store's newest, is from ${last.commit.slice(0, 9)}, newer than ${head.slice(0, 9)} here. Nothing to do. (To go back on purpose: --back.)`, "older");
    } else if (known.size) {
      // An app with no record at all is from before there were any: its next release starts them.
      throw new NotReleased(`nothing says which commit build ${live}, the App Store's newest, is from. Check that ${head.slice(0, 9)} has all of it, then release it with --back.`);
    }
  }
  // A record above the Store's newest: a release under way, or one that failed. The same commit's is used again, unless the Store refused it.
  let build = live + 1;
  const above = Math.max(...known.keys(), 0);
  if (above > live && refused.get(above) === known.get(above).commit) build = above + 1;
  else if (above > live) {
    const { tag, commit } = known.get(above);
    git("fetch", "-q", "origin", `refs/releases/${app}/${above}`);
    const said = git("cat-file", "-p", tag);
    const at = Number(/^tagger .* (\d+) \S+$/m.exec(said)?.[1] ?? 0) * 1000;
    if (commit !== head && Date.now() - at < CLAIM_MS)
      throw new NotReleased(`another release is under way: ${said.split("\n").at(-1)}, from ${commit.slice(0, 9)}, since ${new Date(at).toISOString()}. Run this again once that is over.`, "busy");
    build = commit === head ? above : above + 1;
  }
  const upload = await make(build);
  // The build took a while: what was read above may be over.
  if ((await newest()) !== live) throw new NotReleased(`another release went out while this one was built. Run this again.`, "busy");

  const who = `${userInfo().username}@${hostname()}`;
  const github = (path, body) => JSON.parse(execFileSync("gh", ["api", "--method", "POST", `repos/{owner}/{repo}/git/${path}`, "--input", "-"], { cwd: repo, encoding: "utf8", input: JSON.stringify(body), stdio: ["pipe", "pipe", "pipe"] }));
  if (known.get(build)?.commit !== head) {
    try {
      const tagger = { name: userInfo().username, email: who, date: new Date().toISOString() };
      const { sha } = github("tags", { tag: `${app}-${build}`, message: `${app} build ${build}, by ${who}`, object: head, type: "commit", tagger });
      github("refs", { ref: `refs/releases/${app}/${build}`, sha });
    } catch (e) {
      if (records(git, app).found.has(build)) throw new NotReleased(`another release took build ${build} just now. Run this again once that is over.`, "busy");
      throw new NotReleased(`couldn't record build ${build} in the repository (gh must be signed in): ${String(e.stderr || e.message).trim().split("\n").at(-1)}`);
    }
  }
  try {
    return await upload();
  } catch (e) {
    if (e instanceof UploadRefused) {
      try {
        github("refs", { ref: `refs/releases/${app}/refused-${build}`, sha: head });
      } catch {
        console.warn(`Couldn't record the refusal of build ${build}. Other releases may wait up to 15 minutes.`);
      }
    }
    throw e;
  }
}
