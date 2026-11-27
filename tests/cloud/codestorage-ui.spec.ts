// CodeStorage v2 in the shell, against the local cloud: a repository on the
// server, committed in the browser, made clonable through appOS's prompt,
// cloned and pushed with stock git using a token from the app; and a
// repository from before, on this device, moved to the server.
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, clickApp, dropFile, sideFrame, signInToCloud } from "../e2e/helpers";

const repoRoot = resolve(import.meta.dirname, "../..");
// One build for the file's tests.
test.describe.configure({ mode: "serial" });
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "codestorage-ui-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: other suites build the app at the same time.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_CODESTORAGE_DID: did, APPOS_CODESTORAGE_VERSION: "0.0.2", APPOS_CODESTORAGE_BUILD: "2", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "codestorage.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "credential.helper=", ...args], { cwd, env: GIT_ENV, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

async function commitReadme(app: ReturnType<typeof appFrame>, text: string, first = true) {
  await app.getByRole("button", { name: "Start with a README" }).click();
  await app.getByRole("textbox", { name: "Edit README.md" }).fill(text);
  await app.getByRole("button", { name: "Done" }).click();
  if (first) {
    await app.getByRole("textbox", { name: "Author name" }).fill("Ada Lovelace");
    await app.getByRole("textbox", { name: "Author email" }).fill("ada@example.com");
  }
  await app.getByRole("textbox", { name: "Commit message" }).fill("Add README");
  await app.getByRole("button", { name: "Commit to main" }).click();
  await expect(app.locator(".commit-bar")).toBeHidden();
}

async function rename(app: ReturnType<typeof appFrame>, page: Page, name: string) {
  await app.locator(".name").click();
  await app.getByRole("textbox", { name: "Repository name" }).fill(name);
  await app.getByRole("textbox", { name: "Repository name" }).press("Enter");
  await expect(activeTab(page)).toContainText(name);
}

test("on the server: commit in the browser, make it clonable, a token; stock git clones and pushes; revoked, refused", async ({ page }) => {
  test.setTimeout(180_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const me = `ada-${uniq()}`;
  await signInToCloud(page, me);
  await dropFile(page, "codestorage.swbn", bundle);
  await expect(page.getByText("Added CodeStorage")).toBeVisible();
  await clickApp(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  // On the server: no "only on this device" notice.
  await expect(app.locator(".notice")).toHaveCount(0);
  await rename(app, page, "Engine");
  await commitReadme(app, "# Engine\n\nOn the server.\n");
  await expect(app.locator(".viewer .markdown")).toContainText("On the server.");

  // Clone: closed until its owner opens it, through appOS's prompt.
  await app.locator(".tabs").getByRole("button", { name: "Clone" }).click();
  await app.getByRole("button", { name: "Make clonable" }).click();
  const prompt = page.getByRole("dialog", { name: "Allow connections from the open web to Engine?" });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  // The file's address plus .git.
  const url = (await app.getByLabel("Clone URL").textContent())!;
  expect(url).toBe(`http://localhost:10071/${me}/Engine.git`);
  await app.getByRole("textbox", { name: "Token name" }).fill("laptop");
  await app.getByRole("button", { name: "Create token" }).click();
  const token = (await app.getByLabel("New token").textContent())!;
  expect(token).toMatch(/^csg_/);
  await expect(app.locator(".clone .item")).toContainText("laptop");
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: join(process.env.APPOS_SHOTS, "codestorage-clone.png") });

  // Stock git, with the token as the password.
  const remote = url.replace("http://", `http://git:${token}@`);
  const work = join(dir, `clone-${uniq()}`);
  git(dir, "clone", "-q", remote, work);
  expect(readFileSync(join(work, "README.md"), "utf8")).toBe("# Engine\n\nOn the server.\n");
  expect(git(work, "log", "--format=%an|%s").trim()).toBe("Ada Lovelace|Add README");
  writeFileSync(join(work, "notes.txt"), "pushed with git\n");
  git(work, "add", ".");
  git(work, "commit", "-qm", "Notes from git");
  git(work, "push", "-q");

  // The app reads what git pushed.
  await page.reload();
  await expect(appFrame(page).locator(".row.file", { hasText: "notes.txt" })).toBeVisible();
  await appFrame(page).locator(".tabs").getByRole("button", { name: "Commits" }).click();
  await expect(appFrame(page).locator(".history .item .title")).toHaveText(["Notes from git", "Add README"]);

  // Revoked: git is refused.
  await appFrame(page).locator(".tabs").getByRole("button", { name: "Clone" }).click();
  await appFrame(page).getByRole("button", { name: "Revoke" }).click();
  await appFrame(page).getByRole("button", { name: "Revoke?" }).click();
  await expect(appFrame(page).getByText("No tokens yet.")).toBeVisible();
  expect(() => git(work, "ls-remote", "origin")).toThrow();

  // Renamed: the address follows it, a space and all, and the command names git's folder.
  await rename(appFrame(page), page, "Engine room");
  const moved = `http://localhost:10071/${me}/Engine%20room.git`;
  await expect(appFrame(page).getByLabel("Clone URL")).toHaveText(moved);
  await expect(appFrame(page).locator(".clone")).toContainText(`git clone ${moved} engine-room`);
});

test("a repository from before, on this device, moves to the server with its history", async ({ page }) => {
  test.setTimeout(180_000);
  // Signed out, a new file stays on this device, as in v1.
  await page.goto("/");
  await dropFile(page, "codestorage.swbn", bundle);
  await clickApp(page, "CodeStorage");
  let app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await rename(app, page, "Notebook");
  await commitReadme(app, "# Notebook\n\nFrom this device.\n");
  await expect(app.locator(".notice")).toContainText("only on this device");

  // Signed in, its notice moves it: a new file on the server takes it in, and this one says where it went.
  await signInToCloud(page, `ada-${uniq()}`);
  await clickApp(page, "CodeStorage");
  app = appFrame(page);
  await expect(app.locator(".notice")).toContainText("only on this device");
  await app.locator(".notice").getByRole("button", { name: "Move to server" }).click();
  // The shell's New dialog (appos.newLiveFile()): on the cloud, at the top.
  await page.getByRole("dialog", { name: "New CodeStorage file" }).getByRole("button", { name: "Create" }).click();
  const moved = sideFrame(page);
  await expect(moved.locator(".name")).toHaveText("Notebook");
  await expect(moved.locator(".readme .markdown")).toContainText("From this device.");
  await expect(moved.locator(".notice")).toHaveCount(0);
  await moved.locator(".tabs").getByRole("button", { name: "Commits" }).click();
  await expect(moved.locator(".history .item .title")).toHaveText(["Add README"]);
  await expect(app.getByRole("heading", { name: "Notebook moved to the server" })).toBeVisible();
});
