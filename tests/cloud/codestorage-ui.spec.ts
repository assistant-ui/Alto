// CodeStorage v2 in the shell, against the local cloud: a repository on the
// server, committed in the browser, made clonable through appOS's prompt,
// cloned and pushed with stock git using a token from the app; and a
// repository from before, on this device, moved to the server.
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, clickApp, dropFile, newFromStart, sideBar, sideFrame, signInToCloud } from "../e2e/helpers";
import { DASHBOARD } from "./apps";
import { GIT_CONFIG_ENV } from "../git";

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
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "codestorage.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const GIT_ENV = { ...process.env, ...GIT_CONFIG_ENV, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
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
  await expect(app.getByRole("region", { name: "Changes" })).toBeHidden();
}

async function rename(app: ReturnType<typeof appFrame>, page: Page, name: string) {
  await app.getByRole("navigation", { name: "Repository" }).getByRole("heading").click();
  await app.getByRole("textbox", { name: "Repository name" }).fill(name);
  await app.getByRole("textbox", { name: "Repository name" }).press("Enter");
  await expect(activeTab(page)).toContainText(name);
}

test("on the server: commit in the browser, make it clonable, a token; stock git clones and pushes; revoked, refused", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(180_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const me = `ada-${uniq()}`;
  await signInToCloud(page, me);
  await dropFile(page, "codestorage.swbn", bundle);
  await expect(page.getByText("Added CodeStorage")).toBeVisible();
  await clickApp(page, "CodeStorage");
  await newFromStart(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  // On the server: no "only on this device" notice.
  await expect(app.getByRole("note")).toHaveCount(0);
  await rename(app, page, "Engine");
  await commitReadme(app, "# Engine\n\nOn the server.\n");
  await expect(app.getByRole("region", { name: "README.md" }).locator(".markdown")).toContainText("On the server.");

  // Clone: closed until its owner opens it, through appOS's prompt.
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Clone" }).click();
  await app.getByRole("button", { name: "Make clonable" }).click();
  const prompt = page.getByRole("dialog", { name: "Allow connections from the open web to Engine?" });
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  // The file's address plus .git.
  const url = (await app.getByLabel("Clone URL").textContent())!;
  expect(url).toBe(`${DASHBOARD}/${me}/Engine.git`);
  await app.getByRole("textbox", { name: "Token name" }).fill("laptop");
  await app.getByRole("button", { name: "Create token" }).click();
  const token = (await app.getByLabel("New token").textContent())!;
  expect(token).toMatch(/^csg_/);
  await expect(app.getByRole("list", { name: "Git access tokens" })).toContainText("laptop");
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
  await expect(appFrame(page).getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "notes.txt" })).toBeVisible();
  await appFrame(page).getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Commits" }).click();
  const commits = appFrame(page).getByRole("region", { name: "Commits" }).getByRole("listitem");
  await expect(commits).toHaveCount(2);
  await expect(commits.nth(0)).toContainText("Notes from git");
  await expect(commits.nth(1)).toContainText("Add README");

  // Revoked: git is refused.
  await appFrame(page).getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Clone" }).click();
  await appFrame(page).getByRole("button", { name: "Revoke" }).click();
  await appFrame(page).getByRole("button", { name: "Revoke?" }).click();
  await expect(appFrame(page).getByText("No tokens yet.")).toBeVisible();
  expect(() => git(work, "ls-remote", "origin")).toThrow();

  // Renamed: the address follows it, a space and all, and the command names git's folder.
  await rename(appFrame(page), page, "Engine room");
  const moved = `${DASHBOARD}/${me}/Engine%20room.git`;
  await expect(appFrame(page).getByLabel("Clone URL")).toHaveText(moved);
  await expect(appFrame(page).getByRole("region", { name: "Clone" })).toContainText(`git clone ${moved} engine-room`);
});

test("a repository from before, on this device, moves to the server with its history", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(180_000);
  // Signed out, a new file stays on this device, as in v1.
  await page.goto("/");
  await dropFile(page, "codestorage.swbn", bundle);
  await clickApp(page, "CodeStorage");
  await newFromStart(page, "CodeStorage");
  let app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await rename(app, page, "Notebook");
  await commitReadme(app, "# Notebook\n\nFrom this device.\n");
  await expect(app.getByRole("note")).toContainText("only on this device");

  // Signed in, its notice moves it: a new file on the server takes it in, and this one says where it went.
  await signInToCloud(page, `ada-${uniq()}`);
  await clickApp(page, "CodeStorage");
  app = appFrame(page);
  await expect(app.getByRole("note")).toContainText("only on this device");
  await app.getByRole("note").getByRole("button", { name: "Move to server" }).click();
  // The shell's New dialog (appos.newLiveFile()): on the cloud, at the top.
  await page.getByRole("dialog", { name: "New CodeStorage file" }).getByRole("button", { name: "Create" }).click();
  const moved = sideFrame(page);
  await expect(moved.getByRole("navigation", { name: "Repository" }).getByRole("heading")).toHaveText("Notebook");
  await expect(moved.getByRole("region", { name: "README", exact: true }).locator(".markdown")).toContainText("From this device.");
  await expect(moved.getByRole("note")).toHaveCount(0);
  await moved.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Commits" }).click();
  await expect(moved.getByRole("region", { name: "Commits" }).getByRole("listitem")).toHaveCount(1);
  await expect(moved.getByRole("region", { name: "Commits" }).getByRole("listitem")).toContainText("Add README");
  await expect(app.getByRole("heading", { name: "Notebook moved to the server" })).toBeVisible();
});

/** With APPOS_SHOTS=<dir>: the page in light and dark, on a desktop and a phone. */
async function shots(page: Page, name: string) {
  const dir = process.env.APPOS_SHOTS;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  for (const [scheme, viewport] of [
    ["light", { width: 1280, height: 800 }],
    ["dark", { width: 1280, height: 800 }],
    ["light", { width: 390, height: 844 }],
    ["dark", { width: 390, height: 844 }],
  ] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize(viewport);
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(dir, `${name}-${viewport.width < 600 ? "phone" : "desktop"}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
}

test("Repositories: yours, and the ones opened lately, from appOS (appos.files.list(), recent()); one opens in its tab", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(180_000);
  const me = `ada-${uniq()}`;
  await signInToCloud(page, me);
  await dropFile(page, "codestorage.swbn", bundle);
  await expect(page.getByText("Added CodeStorage")).toBeVisible();
  await clickApp(page, "CodeStorage");
  await newFromStart(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await rename(app, page, "Engine");
  await commitReadme(app, "# Engine\n");

  // New from the list goes through the shell's New dialog: Website in a new folder, Work.
  const repos = () => app.getByRole("navigation", { name: "Repository" }).getByRole("button", { name: "Repositories" }).click();
  await repos();
  await expect(app.getByRole("list", { name: "Your repositories" }).getByRole("listitem")).toHaveCount(1);
  await app.getByRole("toolbar", { name: "Repositories" }).getByRole("button", { name: "New repository" }).click();
  const dialog = page.getByRole("dialog", { name: "New CodeStorage file" });
  await dialog.getByRole("button", { name: "New folder" }).click();
  await dialog.getByRole("textbox", { name: "New folder name" }).fill("Work");
  await dialog.getByRole("textbox", { name: "New folder name" }).press("Enter");
  await expect(dialog.getByRole("navigation", { name: "Location" }).locator('[aria-current="location"]')).toHaveText("Work");
  await dialog.getByRole("button", { name: "Create" }).click();
  // It opens beside this one; named there.
  const side = sideFrame(page);
  await expect(side.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await side.getByRole("navigation", { name: "Repository" }).getByRole("heading").click();
  await side.getByRole("textbox", { name: "Repository name" }).fill("Website");
  await side.getByRole("textbox", { name: "Repository name" }).press("Enter");
  await expect(sideBar(page)).toContainText("Website");
  await sideBar(page).getByRole("button", { name: "Close the side window" }).click();

  // Both, where they are and when they changed; Recent: the ones opened here, newest first. No ids.
  await repos();
  const yours = app.getByRole("list", { name: "Your repositories" });
  await expect(yours.getByRole("listitem")).toHaveCount(2);
  await expect(yours.getByRole("listitem").filter({ hasText: "Website" })).toContainText(/appOS cloud · Work · Changed/);
  await expect(yours.getByRole("listitem").filter({ hasText: "Engine" })).toContainText(/appOS cloud · Changed/);
  await expect(yours).not.toContainText("cloud-Repo-");
  const recent = app.getByRole("list", { name: "Recent" });
  await expect(recent.getByRole("listitem")).toHaveCount(2);
  await expect(recent.getByRole("listitem").first()).toContainText("Website");
  await expect(recent.getByRole("listitem").first()).toContainText("Opened");
  await expect(page.getByText("Added CodeStorage")).toBeHidden({ timeout: 10_000 });
  await shots(page, "codestorage-repositories");

  // Website opens in its own tab, beside this one.
  await yours.getByRole("button", { name: "Website" }).click();
  await expect(sideBar(page)).toContainText("Website");
  await expect(sideFrame(page).getByRole("navigation", { name: "Repository" }).getByRole("heading")).toHaveText("Website");
});

test("a repository made through New keeps the name typed there", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  await signInToCloud(page, `ada-${uniq()}`);
  await dropFile(page, "codestorage.swbn", bundle);
  await expect(page.getByText("Added CodeStorage")).toBeVisible();
  await clickApp(page, "CodeStorage");
  await newFromStart(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await rename(app, page, "Engine");
  const repos = () => app.getByRole("navigation", { name: "Repository" }).getByRole("button", { name: "Repositories" }).click();
  await repos();
  await expect(app.getByRole("list", { name: "Your repositories" }).getByRole("listitem")).toHaveCount(1);
  await app.getByRole("toolbar", { name: "Repositories" }).getByRole("button", { name: "New repository" }).click();
  const dialog = page.getByRole("dialog", { name: "New CodeStorage file" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Gearbox");
  await dialog.getByRole("button", { name: "Create" }).click();
  // The repository, its tab and the list all keep "Gearbox": nothing renames it "New repository".
  const side = sideFrame(page);
  await expect(side.getByRole("heading", { name: "Gearbox is empty" })).toBeVisible();
  await expect(side.getByRole("navigation", { name: "Repository" }).getByRole("heading")).toHaveText("Gearbox");
  await expect(sideBar(page)).toContainText("Gearbox");
  await sideBar(page).getByRole("button", { name: "Close the side window" }).click();
  await repos();
  const yours = app.getByRole("list", { name: "Your repositories" });
  await expect(yours.getByRole("listitem")).toHaveCount(2);
  await expect(yours.getByRole("listitem").filter({ hasText: "Gearbox" })).toHaveCount(1);
  // Opened again, it is still Gearbox: the repository keeps the name.
  await yours.getByRole("button", { name: "Gearbox" }).click();
  await expect(sideFrame(page).getByRole("navigation", { name: "Repository" }).getByRole("heading")).toHaveText("Gearbox");
});
