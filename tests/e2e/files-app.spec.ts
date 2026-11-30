import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, dropFile, homeIcon, iconlessBundle, installByDrop, openApps, sideBar, sideFrame } from "./helpers";

// The Files app (apps/files, 01-spec/01-app-files.md "The Files app"): the
// hosts, then a host's folders and files; open, rename, delete. Only the Files
// app's DID may list them; dev builds let a test copy (a did:key) pass as it.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let did: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-files-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: another worker (--repeat-each) builds the app at the same time with its own DID.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repo, APPOS_FILES_DID: did, APPOS_FILES_VERSION: "0.0.1", APPOS_FILES_BUILD: "1", APPOS_FILES_OUT: built };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/files/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "files.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);
});

test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Todo and Notes, each with a file on this device, and the Files app. */
async function setUp(page: Page, { trusted }: { trusted: boolean }) {
  await page.goto("/");
  if (trusted) await page.evaluate((d) => localStorage.setItem("appos:dev-files-did", d), did);
  await installByDrop(page);
  await dropFile(page, "notes.wbn", iconlessBundle("Notes"));
  await openApps(page);
  await expect(homeIcon(page, "Notes")).toBeVisible();
  for (const name of ["Todo", "Notes"]) {
    await (await openApps(page)).getByRole("button", { name, exact: true }).click();
    await expect(activeTab(page)).toContainText(name);
  }
  await dropFile(page, "files.swbn", bundle);
  await openApps(page);
  await expect(homeIcon(page, "Files")).toBeVisible();
  await homeIcon(page, "Files").click();
  await expect(activeTab(page)).toContainText("Files");
}

test("shows the hosts, then a host's files; rename, delete, and double-click opens a file in its app", async ({ page }) => {
  await setUp(page, { trusted: true });
  const files = appFrame(page);
  const pane = files.getByRole("listbox", { name: "Hosts" });
  // Every host shows, files or not. Its own file isn't a user's file.
  await expect(pane.getByRole("option", { name: /This device/ })).toContainText("2 files");
  await expect(pane.getByRole("option", { name: /appOS cloud/ })).toContainText("0 files");
  await expect(files.getByRole("navigation", { name: "Where you are" })).toHaveText("Files");

  // Double-click a host: its files, by name, with a crumb back.
  await pane.getByRole("option", { name: /This device/ }).dblclick();
  const here = files.getByRole("listbox", { name: "Files" });
  await expect(here.getByRole("option")).toHaveCount(2);
  await expect(here.getByRole("option").nth(0)).toContainText("Notes");
  await expect(here.getByRole("option").nth(1)).toContainText("Todo");
  await expect(files.getByRole("navigation", { name: "Where you are" })).toHaveText("Files›This device");
  // This device keeps no folders or Trash yet.
  await expect(files.getByRole("button", { name: "New folder" })).toHaveCount(0);

  // Rename: a taken name is refused, a free one sticks.
  await here.getByRole("button", { name: "More for Notes" }).click();
  await files.getByRole("menuitem", { name: "Rename…" }).click();
  await files.getByRole("textbox", { name: "Name" }).fill("todo");
  await files.getByRole("button", { name: "Rename" }).click();
  await expect(files.getByRole("status")).toContainText('already "todo"');
  await here.getByRole("button", { name: "More for Notes" }).click();
  await files.getByRole("menuitem", { name: "Rename…" }).click();
  await files.getByRole("textbox", { name: "Name" }).fill("Groceries");
  await files.getByRole("button", { name: "Rename" }).click();
  await expect(here.getByRole("option").nth(0)).toContainText("Groceries");

  // List view: kind, size and opened columns.
  await files.getByRole("button", { name: "List" }).click();
  await expect(here).toHaveAttribute("data-layout", "list");

  // On a wide screen the file opens beside Files, in the side window.
  await here.getByRole("option", { name: /Todo/ }).dblclick();
  await expect(sideBar(page)).toContainText("Todo");
  await expect(sideFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
  await expect(activeTab(page)).toContainText("Files");

  // Delete: one confirm, Cancel first; then it's gone from this device.
  await here.getByRole("button", { name: "More for Groceries" }).click();
  await files.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(files.getByRole("heading", { name: "Delete Groceries?" })).toBeVisible();
  await files.getByRole("button", { name: "Delete" }).click();
  await expect(here.getByRole("option")).toHaveCount(1);

  // The crumb goes back to the hosts.
  await files.getByRole("button", { name: "Files", exact: true }).click();
  await expect(files.getByRole("listbox", { name: "Hosts" }).getByRole("option", { name: /This device/ })).toContainText("1 file");
});

test("another app (any other DID) can't list files", async ({ page }) => {
  await setUp(page, { trusted: false });
  await expect(appFrame(page).getByRole("status")).toHaveText("Only the Files app from the App Store can list your files.");
});
