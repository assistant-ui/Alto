// Stock git through `appos git-credential` (docs/oauth.md, "git") against the local cloud stack: a CodeStorage
// repository its owner never opened to the web, so only its members reach it. `appos git-setup` points git at the
// helper; the first clone gets appOS's 401, the helper prints the consent page's URL (no browser here) and waits on
// its loopback redirect; the person allows it through the consent page's API, as tests/cloud/agent.ts does. Then
// clone, push and fetch need nothing more. The helper is appOS's own client (appos-git), so Deny goes back to it.
// Also: a non-member is refused, a token about to run out is refreshed, and a revoked grant is erased and signed in
// for again. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkRequest, decide, post, uniq } from "./agent";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
const CLI = join(repoRoot, "scripts/appos.mjs");
test.describe.configure({ mode: "serial" });

let dir: string;
let backend: string;
let app: { did: string; swbn: Uint8Array; hash: string };
let owner: Frame;
let ownerShell: Shell;
let repo: string;
let url: string;
const ada = `ada-${uniq()}`;
const bob = `bob-${uniq()}`;
const carol = `carol-${uniq()}`;
/** Each person's machine: their own HOME (the helper's tokens, git's global config). */
const homes: Record<string, string> = {};
const PUSH_LIMIT = 2 * 1024 * 1024;

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "git-credential-"));
  // The real CodeStorage backend, built as the app's publish builds it.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_CODESTORAGE_VERSION: "0.0.0", APPOS_CODESTORAGE_BUILD: "1", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
  // CodeStorage declares the body limit its git takes (appos.openWeb.maxBody: 12 MB); 2 MB here, to push past both sides.
  app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "CodeStorage", classes: ["Repo"], backend, appos: { openWeb: { maxBody: PUSH_LIMIT } } });
  ownerShell = await Shell.as(ada);
  owner = await Frame.open(ownerShell, app, "1.0.0");
  repo = `/actor/${(await owner.json("/actors/Repo?name=Demo%20repo", { method: "POST" })).body.id as string}`;
  expect((await owner.json(`${repo}/api/refs`)).body).toMatchObject({ head: "main", role: "owner" });
  // The owner's handle, claimed as Home does: the address starts with it. Never opened to the web.
  await ownerShell.fetch("/api/cloud/actors");
  url = `${DASHBOARD}/${ada}/Demo%20repo.git`;
  expect((await owner.json(`${repo}/_members`, post({ user: bob, role: "editor" }))).status).toBe(200);
  for (const who of [ada, bob, carol]) {
    homes[who] = mkdtempSync(join(tmpdir(), `home-${who}-`));
    // One-time setup on each machine.
    expect(execFileSync(process.execPath, [CLI, "git-setup", DASHBOARD], { env: envFor(who), encoding: "utf8" })).toContain(DASHBOARD);
  }
});
test.afterAll(() => {
  for (const d of [dir, ...Object.values(homes)]) if (d) rmSync(d, { recursive: true, force: true });
});

/** Stock git on `who`'s machine: their HOME and global config (the setup's), none of this machine's, never prompting, no browser. */
function envFor(who: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: homes[who],
    GIT_CONFIG_GLOBAL: join(homes[who]!, ".gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
    APPOS_NO_BROWSER: "1",
    GIT_AUTHOR_NAME: who,
    GIT_AUTHOR_EMAIL: `${who}@example.com`,
    GIT_COMMITTER_NAME: who,
    GIT_COMMITTER_EMAIL: `${who}@example.com`,
  };
}

/** git as `who`, in `cwd`: its exit, its output, and the consent page's URL once the helper prints one. */
function git(who: string, cwd: string, ...args: string[]) {
  const child = spawn("git", ["-c", "init.defaultBranch=main", ...args], { cwd, env: envFor(who) });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const done = new Promise<{ code: number | null; stdout: string; stderr: string }>((r) => child.on("close", (code) => r({ code, stdout, stderr })));
  const page = async () => {
    for (let i = 0; i < 400; i++) {
      const m = /(http:\/\/\S+\/oauth\/authorize\?\S+)/.exec(stderr);
      if (m) return new URL(m[1]!);
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`git printed no consent page: ${stderr}`);
  };
  return { done, page };
}

/** git that must work without asking anyone. */
async function quietly(who: string, cwd: string, ...args: string[]) {
  const r = await git(who, cwd, ...args).done;
  expect(r.code, `git ${args.join(" ")}: ${r.stderr}`).toBe(0);
  expect(r.stderr).not.toContain("/oauth/authorize");
  return r.stdout;
}

/** The person allows it on the consent page (its API), and their browser lands on the helper's redirect. */
async function allow(person: Shell, page: URL) {
  const checked = await checkRequest(person, page.search);
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  const back = await decide(person, checked.body.request, true);
  expect(back.origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect((await fetch(back)).status).toBe(200);
  return checked.body;
}

/** A clone that the person has to allow first. */
async function cloneAllowed(who: string, into: string) {
  const run = git(who, dir, "clone", url, into);
  const page = await run.page();
  expect(page.searchParams.get("resource")).toBe(url);
  const checked = await allow(await Shell.as(who), page);
  const r = await run.done;
  expect(r.code, r.stderr).toBe(0);
  return checked;
}

const tokenFiles = (who: string) => {
  const store = join(homes[who]!, ".config/appos/git");
  return existsSync(store) ? readdirSync(store).filter((f) => f.endsWith(".json")) : [];
};
const entryOf = (who: string) => JSON.parse(readFileSync(join(homes[who]!, ".config/appos/git", tokenFiles(who)[0]!), "utf8"));

test("a member clones, pushes and fetches a members-only repository after allowing git once", async () => {
  // Bob (an editor) clones the empty repository: appOS's 401, the helper's sign-in. Deny goes back to git at once.
  const b = join(dir, `bob-${uniq()}`);
  const denied = git(bob, dir, "clone", url, b);
  const asked = await checkRequest(await Shell.as(bob), (await denied.page()).search);
  expect(asked.body).toMatchObject({ client: { id: "appos-git", kind: "appos", name: "git" }, via: "git", role: "editor", file: { name: "Demo repo" } });
  const back = await decide(await Shell.as(bob), asked.body.request, false);
  expect(back.searchParams.get("error")).toBe("access_denied");
  expect((await fetch(back)).status).toBe(200);
  const r = await denied.done;
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("appOS didn't sign git in: The person declined.");
  expect(tokenFiles(bob)).toEqual([]);
  // Then his Allow.
  expect(await cloneAllowed(bob, b)).toMatchObject({ client: { kind: "appos" }, via: "git", role: "editor" });
  writeFileSync(join(b, "README.md"), "# Demo\n");
  await quietly(bob, b, "add", ".");
  await quietly(bob, b, "commit", "-qm", "First");
  await quietly(bob, b, "push", "-q", "origin", "main");
  const head = (await quietly(bob, b, "rev-parse", "HEAD")).trim();
  expect((await owner.json(`${repo}/api/refs`)).body.branches.main).toBe(head);

  // Ada, the owner, on her machine: her own Allow, then a push Bob fetches.
  const a = join(dir, `ada-${uniq()}`);
  expect(await cloneAllowed(ada, a)).toMatchObject({ client: { kind: "appos", name: "git" }, via: "git", role: "owner" });
  expect(readFileSync(join(a, "README.md"), "utf8")).toBe("# Demo\n");
  writeFileSync(join(a, "notes.txt"), "from ada\n");
  await quietly(ada, a, "add", ".");
  await quietly(ada, a, "commit", "-qm", "From Ada");
  await quietly(ada, a, "push", "-q");
  await quietly(bob, b, "fetch", "-q");
  expect((await quietly(bob, b, "rev-parse", "origin/main")).trim()).toBe((await quietly(ada, a, "rev-parse", "HEAD")).trim());
  await quietly(bob, b, "pull", "-q", "--ff-only");
  expect(readFileSync(join(b, "notes.txt"), "utf8")).toBe("from ada\n");

  // The token is kept for the helper alone and never lands in the repository's config or URL.
  const store = join(homes[bob]!, ".config/appos/git");
  expect(statSync(store).mode & 0o777).toBe(0o700);
  for (const f of readdirSync(store)) expect(statSync(join(store, f)).mode & 0o777, f).toBe(0o600);
  const { access_token, refresh_token, resource } = entryOf(bob);
  expect(resource).toBe(url);
  for (const f of [".git/config", ".git/FETCH_HEAD"]) {
    const text = readFileSync(join(b, f), "utf8");
    expect(text).not.toContain(access_token);
    expect(text).not.toContain(refresh_token);
  }
  expect((await quietly(bob, b, "remote", "get-url", "origin")).trim()).toBe(url);

  // The Share sheet lists both: Bob's git and Ada's.
  const agents = (await owner.json(`${repo}/_agents`)).body.agents as { user: string; via: string; resource: string }[];
  expect(agents.map((g) => [g.user, g.via, g.resource]).sort()).toEqual([
    [ada, "git", url],
    [bob, "git", url],
  ].sort());
});

test("a push over 1 MB goes through, up to the limit the app declares for git; past it, git gets 413", async () => {
  const a = join(dir, `ada-big-${uniq()}`);
  await quietly(ada, dir, "clone", "-q", url, a);
  const random = (n: number) => Buffer.from(Array.from({ length: n }, () => Math.floor(Math.random() * 256)));
  // 1.5 MB that doesn't compress: a pack over the 1 MB every other request keeps, sent chunked as git does past 1 MB.
  writeFileSync(join(a, "big.bin"), random(1536 * 1024));
  await quietly(ada, a, "add", ".");
  await quietly(ada, a, "commit", "-qm", "Big");
  await quietly(ada, a, "push", "-q");
  const head = (await quietly(ada, a, "rev-parse", "HEAD")).trim();
  expect((await owner.json(`${repo}/api/refs`)).body.branches.main).toBe(head);
  // Past the app's own limit: refused, and nothing moved.
  writeFileSync(join(a, "bigger.bin"), random(PUSH_LIMIT + 512 * 1024));
  await quietly(ada, a, "add", ".");
  await quietly(ada, a, "commit", "-qm", "Bigger");
  const refused = await git(ada, a, "push", "origin", "main").done;
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toContain("413");
  expect((await owner.json(`${repo}/api/refs`)).body.branches.main).toBe(head);
  await quietly(ada, a, "reset", "-q", "--hard", "HEAD~1");
});

test("a token about to run out is refreshed, without asking", async () => {
  const b = join(dir, `bob-${uniq()}`);
  await quietly(bob, dir, "clone", "-q", url, b);
  const before = entryOf(bob);
  // Four minutes left: less than a long push needs, so the next git refreshes first.
  writeFileSync(join(homes[bob]!, ".config/appos/git", tokenFiles(bob)[0]!), JSON.stringify({ ...before, expires_at: Date.now() + 4 * 60_000 }));
  await quietly(bob, b, "fetch", "-q");
  const after = entryOf(bob);
  expect(after.access_token).not.toBe(before.access_token);
  expect(after.refresh_token).not.toBe(before.refresh_token);
  expect(after.expires_at).toBeGreaterThan(Date.now() + 55 * 60_000);
  // The new token is the one that works now.
  writeFileSync(join(b, "r.txt"), "refreshed\n");
  await quietly(bob, b, "add", ".");
  await quietly(bob, b, "commit", "-qm", "Refreshed");
  await quietly(bob, b, "push", "-q");
  expect(entryOf(bob).access_token).toBe(after.access_token);
});

test("revoked in the Share sheet: git's next try fails and erases the token; the one after asks again", async () => {
  const b = join(dir, `bob-${uniq()}`);
  await quietly(bob, dir, "clone", "-q", url, b);
  const agents = (await owner.json(`${repo}/_agents`)).body.agents as { id: string; user: string }[];
  const bobs = agents.find((g) => g.user === bob)!;
  expect((await owner.json(`${repo}/_agents`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: bobs.id }) })).status).toBe(200);
  // The token the helper still holds is refused: git erases it.
  const refused = await git(bob, b, "fetch", "-q").done;
  expect(refused.code).not.toBe(0);
  expect(refused.stderr).toMatch(/Authentication failed|401/);
  expect(tokenFiles(bob)).toEqual([]);
  // The next git signs in again.
  const run = git(bob, b, "fetch", "-q");
  await allow(await Shell.as(bob), await run.page());
  expect((await run.done).code).toBe(0);
  expect(tokenFiles(bob)).toHaveLength(1);
});

test("a non-member is refused on the consent page and gets no token; a viewer fetches but doesn't push", async () => {
  const run = git(carol, dir, "clone", url, join(dir, `carol-${uniq()}`));
  const page = await run.page();
  const carolShell = await Shell.as(carol);
  const checked = await checkRequest(carolShell, page.search);
  expect(checked.status).toBe(400);
  expect(checked.body.error).toBe("invalid_target");
  // Back, to the helper, with the error.
  expect((await fetch(checked.body.redirect)).status).toBe(200);
  const r = await run.done;
  expect(r.code).not.toBe(0);
  expect(r.stderr).toContain("appOS didn't sign git in: Nothing at");
  expect(tokenFiles(carol)).toEqual([]);
  // The address answers her nothing either way.
  const refs = await fetch(`${url}/info/refs?service=git-upload-pack`);
  expect(refs.status).toBe(401);

  // As a viewer, Carol's git fetches, and a push is refused in git's own words.
  expect((await owner.json(`${repo}/_members`, post({ user: carol, role: "viewer" }))).status).toBe(200);
  const c = join(dir, `carol-${uniq()}`);
  expect(await cloneAllowed(carol, c)).toMatchObject({ role: "viewer", via: "git" });
  expect(readFileSync(join(c, "README.md"), "utf8")).toBe("# Demo\n");
  writeFileSync(join(c, "y.txt"), "y\n");
  await quietly(carol, c, "add", ".");
  await quietly(carol, c, "commit", "-qm", "y");
  const push = await git(carol, c, "push", "origin", "main").done;
  expect(push.code).not.toBe(0);
  expect(push.stderr).toContain("You can fetch from this repository, not push to it.");
});
