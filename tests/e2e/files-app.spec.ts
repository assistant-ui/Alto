import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, dropFile, homeIcon, iconlessBundle, installByDrop, openApps } from "./helpers";

// The Files app (apps/files, 01-spec/01-app-files.md "The Files app"): every
// app's files by host, then by app, and Open in <app>. Only the Files app's
// DID may list them; dev builds let a test copy (a did:key) pass as it.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let did: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-files-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  const env = { ...process.env, INIT_CWD: repo, APPOS_FILES_DID: did, APPOS_FILES_VERSION: "0.0.1", APPOS_FILES_BUILD: "1" };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/files/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "files.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", "apps/files", "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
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

test("lists every app's files by host, then app; Open in <app> opens the file there", async ({ page }) => {
  await setUp(page, { trusted: true });
  const files = appFrame(page);
  const device = files.getByRole("region", { name: "This device" });
  await expect(device.getByRole("heading", { level: 2 })).toContainText("2 files");
  await expect(device.getByRole("list", { name: "Todo files on This device" }).getByRole("listitem")).toHaveCount(1);
  await expect(device.getByRole("list", { name: "Notes files on This device" }).getByRole("listitem")).toHaveCount(1);
  // Every host shows, files or not. Its own file isn't a user's file.
  await expect(files.getByRole("region", { name: "appOS cloud" })).toContainText("No files here.");
  await expect(device.getByRole("list", { name: /^Files files/ })).toHaveCount(0);

  await device.getByRole("button", { name: "Open in Todo" }).click();
  await expect(activeTab(page)).toContainText("Todo");
  await expect(appFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
});

test("another app (any other DID) can't list files", async ({ page }) => {
  await setUp(page, { trusted: false });
  await expect(appFrame(page).getByRole("status")).toHaveText("Only the Files app from the App Store can list your files.");
});
