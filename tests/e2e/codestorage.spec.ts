import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, clickApp, dropFile, homeIcon, newFromStart, openApps, sideFrame, sideBar } from "./helpers";
import { GIT_CONFIG_ENV } from "../git";

// CodeStorage (apps/codestorage): each file is a git repository. A repository
// starts empty, takes files and commits, shows its files with the README
// under them, Commits with diffs, opens another of its files, and downloads
// as a bundle stock git clones.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-codestorage-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: another worker (--repeat-each) builds the app at the same time with its own DID.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repo, APPOS_CODESTORAGE_DID: did, APPOS_CODESTORAGE_VERSION: "0.0.1", APPOS_CODESTORAGE_BUILD: "1", APPOS_CODESTORAGE_OUT: built };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/codestorage/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "codestorage.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);
});

test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...GIT_CONFIG_ENV } });

test("a repository: README, upload, commits with diffs, and a bundle git clones", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "codestorage.swbn", bundle);
  await openApps(page);
  await expect(homeIcon(page, "CodeStorage")).toBeVisible();
  await clickApp(page, "CodeStorage");
  // A file-based app: its start page, then New file.
  await newFromStart(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();

  // The name is the file's name in appOS.
  await app.getByRole("button", { name: "New repository" }).click();
  await app.getByRole("textbox", { name: "Repository name" }).fill("Hello");
  await app.getByRole("textbox", { name: "Repository name" }).press("Enter");
  await expect(activeTab(page)).toContainText("Hello");

  await app.getByRole("button", { name: "Start with a README" }).click();
  const editor = app.getByRole("textbox", { name: "Edit README.md" });
  await expect(editor).toHaveValue("# Hello\n");
  await editor.fill("# Hello\n\nA repository in appOS.\n");
  await app.getByRole("button", { name: "Done" }).click();

  await app.getByRole("textbox", { name: "Author name" }).fill("Ada Lovelace");
  await app.getByRole("textbox", { name: "Author email" }).fill("ada@example.com");
  await app.getByRole("textbox", { name: "Commit message" }).fill("Add README");
  await app.getByRole("button", { name: "Commit to main" }).click();
  await expect(app.getByRole("region", { name: "Changes" })).toBeHidden();
  await expect(app.getByRole("region", { name: "README.md" }).locator(".markdown")).toContainText("A repository in appOS.");

  // The repository's home: its files, each with its last commit, and the README under them.
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Code" }).click();
  await expect(app.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "README.md" })).toContainText("Add README");
  await expect(app.getByRole("region", { name: "README", exact: true }).locator(".markdown")).toContainText("A repository in appOS.");

  // Upload a file: a change until the next commit, highlighted.
  await app.getByRole("button", { name: "Add file" }).click();
  const chooser = page.waitForEvent("filechooser");
  await app.getByRole("menuitem", { name: "Upload files" }).click();
  await (await chooser).setFiles({ name: "app.ts", mimeType: "text/plain", buffer: Buffer.from("export const answer: number = 42;\n") });
  const added = app.getByRole("list", { name: "Files" }).getByRole("listitem").filter({ hasText: "app.ts" });
  await expect(added).toContainText("Added, not committed");
  await added.click();
  await expect(app.getByRole("region", { name: "app.ts" }).locator(".hljs-keyword").first()).toHaveText("export");
  await expect(app.getByRole("region", { name: "Changes" })).toContainText("as Ada Lovelace");
  await app.getByRole("textbox", { name: "Commit message" }).fill("Add the answer");
  await app.getByRole("button", { name: "Commit to main" }).click();
  await expect(app.getByRole("region", { name: "Changes" })).toBeHidden();

  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Commits" }).click();
  const commits = app.getByRole("region", { name: "Commits" }).getByRole("listitem");
  await expect(commits).toHaveCount(2);
  await expect(commits.nth(0)).toContainText("Add the answer");
  await expect(commits.nth(1)).toContainText("Add README");
  await commits.filter({ hasText: "Add the answer" }).click();
  await expect(app.getByRole("region", { name: "Commit" })).toContainText("Showing 1 changed file with 1 addition and 0 deletions.");
  await expect(app.locator('[data-kind="add"] > :last-child')).toHaveText(["export const answer: number = 42;"]);

  // Download: every branch as a git bundle, which stock git clones.
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Code" }).click();
  await app.getByRole("main").getByRole("button", { name: "Clone" }).click();
  const download = page.waitForEvent("download");
  await app.getByRole("button", { name: "Download bundle" }).click();
  const file = join(dir, "hello.bundle");
  await (await download).saveAs(file);
  git(dir, "clone", "--quiet", file, "clone");
  expect(readFileSync(join(dir, "clone/app.ts"), "utf8")).toBe("export const answer: number = 42;\n");
  expect(git(join(dir, "clone"), "log", "--format=%s <%ae>").trim().split("\n")).toEqual(["Add the answer <ada@example.com>", "Add README <ada@example.com>"]);

  // A commit of many files says every file's lines and the totals at once, and opens at most five boxes by
  // appos-ui/diff-counts' rule: never a lockfile, and another is diffed when it's opened (AUI-766: diffing and drawing
  // them all at once froze the page).
  await app.getByRole("button", { name: "Add file" }).click();
  const seven = page.waitForEvent("filechooser");
  await app.getByRole("menuitem", { name: "Upload files" }).click();
  await (await seven).setFiles([
    { name: "bun.lock", mimeType: "text/plain", buffer: Buffer.from("{ lockfileVersion: 1 }\n") },
    ...Array.from({ length: 6 }, (_, i) => ({ name: `n${i}.txt`, mimeType: "text/plain", buffer: Buffer.from(`number ${i}\n`) })),
  ]);
  await app.getByRole("textbox", { name: "Commit message" }).fill("Add seven files");
  await app.getByRole("button", { name: "Commit to main" }).click();
  await expect(app.getByRole("region", { name: "Changes" })).toBeHidden();
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Commits" }).click();
  await commits.filter({ hasText: "Add seven files" }).click();
  const shown = app.getByRole("region", { name: "Commit", exact: true });
  const boxes = shown.locator("details");
  await expect(boxes).toHaveCount(7);
  await expect(shown).toContainText("Showing 7 changed files with 7 additions and 0 deletions.");
  await expect(shown.locator("details[open] summary")).toHaveText([/n0\.txt/, /n1\.txt/, /n2\.txt/, /n3\.txt/, /n4\.txt/]);
  await expect(shown.locator('[data-kind="add"] > :last-child')).toHaveText(["number 0", "number 1", "number 2", "number 3", "number 4"]);
  // A closed box says its lines too.
  await expect(boxes.nth(0).locator("summary")).toContainText("+1 −0");
  await expect(boxes.nth(6).locator("summary")).toContainText("+1 −0");
  await boxes.nth(6).locator("summary").click();
  await expect(boxes.nth(6).locator('[data-kind="add"] > :last-child')).toHaveText("number 5");

  // A binary file has no lines: its box says binary, not +0 −0, and opens like any counted file's, as in Bakeoff.
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Code" }).click();
  await app.getByRole("button", { name: "Add file" }).click();
  const png = page.waitForEvent("filechooser");
  await app.getByRole("menuitem", { name: "Upload files" }).click();
  await (await png).setFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]) });
  await app.getByRole("textbox", { name: "Commit message" }).fill("Add a logo");
  await app.getByRole("button", { name: "Commit to main" }).click();
  await expect(app.getByRole("region", { name: "Changes" })).toBeHidden();
  await app.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Commits" }).click();
  await commits.filter({ hasText: "Add a logo" }).click();
  await expect(shown).toContainText("Showing 1 changed file with 0 additions and 0 deletions.");
  await expect(shown.locator("details[open] summary")).toHaveText([/^binarylogo\.png/]);
  await expect(shown.locator("details")).toContainText("A binary file.");
});

test("New makes another repository; Repositories opens it again", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "codestorage.swbn", bundle);
  await clickApp(page, "CodeStorage");
  // A file-based app: its start page, then New file.
  await newFromStart(page, "CodeStorage");
  const app = appFrame(page);
  await expect(app.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await app.getByRole("button", { name: "Repositories" }).click();
  await app.getByRole("toolbar", { name: "Repositories" }).getByRole("button", { name: "New repository" }).click();
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(2);

  // On a wide screen it opens beside the first. Name it, then close the side window.
  const side = sideFrame(page);
  await expect(side.getByRole("heading", { name: "New repository is empty" })).toBeVisible();
  await side.getByRole("navigation", { name: "Repository" }).getByRole("heading").click();
  await side.getByRole("textbox", { name: "Repository name" }).fill("Second");
  await side.getByRole("textbox", { name: "Repository name" }).press("Enter");
  await expect(side.getByRole("navigation", { name: "Repository" }).getByRole("heading")).toHaveText("Second");
  // The shell has the name too (the side window's bar) before the window goes.
  await expect(sideBar(page)).toContainText("Second");
  await page.getByRole("button", { name: "Close the side window" }).click();

  // The first lists both under Your repositories, and opens the second in its own tab again.
  await app.getByRole("button", { name: "Repositories" }).click();
  const yours = app.getByRole("list", { name: "Your repositories" });
  // Shown again with the new name (the list from before still says New repository twice).
  await expect(yours).toContainText("Second");
  await expect(yours.getByRole("listitem")).toHaveCount(2);
  await yours.getByRole("button", { name: "Second" }).click();
  await expect(sideFrame(page).getByRole("heading", { name: "Second is empty" })).toBeVisible();
});
