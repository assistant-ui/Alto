import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { TODO_WBN, activeTab, appFrame, goHome, homeFile, homeIcon, iconlessBundle, installByDrop, openApps, openRecentFiles } from "./helpers";

// App-centric Home (decision 26): Home shows apps; opening one goes straight
// into its last-used file, or a new one; App info lists its files and where
// each is stored; Recent files is the files-first list (decision 19).
// Deleting a file takes its data. Files from other hosts:
// tests/cloud/home-ui.spec.ts.

const rows = (page: Page) => page.locator(".home .file-row");

/** Opens a file the way "Open with appOS" does: it runs. */
async function openFile(page: Page, name: string, bytes: Uint8Array) {
  const id = await page.evaluate(
    async ({ name, b64 }) => {
      const bin = atob(b64);
      const data = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const apps = await import("/src/lib/apps.ts" as string);
      return apps.openFile(new File([data], name)) as Promise<string>;
    },
    { name, b64: Buffer.from(bytes).toString("base64") },
  );
  await page.goto(`/apps/${id}`);
  return id;
}

test("Home shows apps; opening one makes a file, then opens the last-used one; App info lists its files", async ({ page }) => {
  await page.goto("/");
  await installByDrop(page);
  await expect(page.locator("#home-title")).toHaveText("Apps");
  await openRecentFiles(page);
  await expect(rows(page)).toHaveCount(0);
  await expect(page.locator(".home-empty")).toHaveText("No files yet. Open an app.");

  // No file yet: opening the app makes one and opens it, with no sheet in between.
  await (await openApps(page)).getByRole("button", { name: "Todo", exact: true }).click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  const first = new URL(page.url()).pathname;
  await expect(appFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
  await openRecentFiles(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("This device");

  // One file: the app opens it again.
  await (await openApps(page)).getByRole("button", { name: "Todo", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${first}$`));

  await openApps(page);
  await homeIcon(page, "Todo").click({ button: "right" });
  await page.getByRole("menu", { name: "Todo" }).getByRole("menuitem", { name: "New" }).click();
  await expect(activeTab(page)).toContainText("Todo 2");
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  await expect(page).not.toHaveURL(new RegExp(`${first}$`));
  const second = new URL(page.url()).pathname;
  await expect(activeTab(page)).toContainText("Todo 2");
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(2);

  // Both in Recent files, newest first.
  await openRecentFiles(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText("Todo 2");

  // Several: the app opens straight into the one used last, no sheet.
  await homeFile(page, "Todo").click();
  await expect(page).toHaveURL(new RegExp(`${first}$`));
  await (await openApps(page)).getByRole("button", { name: "Todo", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${first}$`));
  await expect(page.getByRole("dialog", { name: "Todo" })).toHaveCount(0);

  // App info lists its files, where each is stored, and opens one.
  await openApps(page);
  await homeIcon(page, "Todo").click({ button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  const info = page.getByRole("dialog", { name: "Todo" });
  const list = info.getByRole("region", { name: "Files" }).getByRole("list", { name: "Todo files" });
  await expect(list.getByRole("listitem")).toHaveCount(2);
  await expect(list.getByRole("listitem").first()).toContainText("Todo");
  await expect(list.getByRole("listitem").first()).toContainText("This device");
  await list.getByRole("button", { name: /^Todo 2/ }).click();
  await expect(info).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`${second}$`));

  // Deleting a file (in Recent files) asks first, then its tab closes.
  await openRecentFiles(page);
  await page.getByRole("button", { name: "More for Todo 2" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete Todo 2?" });
  await expect(confirm).toContainText("Its data on this device is deleted.");
  await confirm.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(1);
  await expect(rows(page)).toHaveCount(1);
  await homeFile(page, "Todo").click();
  await expect(page).toHaveURL(new RegExp(`${first}$`));
});

test("an opened file just runs and is on Home; Home's menu deletes it", async ({ page }) => {
  await page.goto("/");
  await openFile(page, "todo.wbn", readFileSync(TODO_WBN));
  await expect(appFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
  await openRecentFiles(page);
  await expect(homeFile(page, "Todo")).toBeVisible();

  await openFile(page, "notes.wbn", iconlessBundle("Notes"));
  await openRecentFiles(page);
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "More for Notes" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("alertdialog", { name: "Delete Notes?" }).getByRole("button", { name: "Delete" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.locator(".app-tabs .app-tab", { hasText: "Notes" })).toHaveCount(0);

  // The Delete key on a file asks too; Cancel (the default) keeps it. A right-click is the menu.
  await rows(page).first().locator(".file-row-open").press("Delete");
  const confirm = page.getByRole("alertdialog", { name: "Delete Todo?" });
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(confirm).toHaveCount(0);
  await rows(page).first().locator(".file-row-open").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm).toHaveCount(0);
  // Right after a Cancel, the key asks again.
  await rows(page).first().locator(".file-row-open").press("Delete");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(rows(page)).toHaveCount(1);
});

test("removing an app deletes its files and their data on its origin", async ({ page }) => {
  await page.goto("/");
  await installByDrop(page);
  await (await openApps(page)).getByRole("button", { name: "Todo", exact: true }).click();
  const frame = appFrame(page);
  await frame.getByRole("textbox").fill("remember me");
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.getByText("remember me")).toBeVisible();
  // Remove asks first; then the app, its file and its data are gone.
  await openApps(page);
  await homeIcon(page, "Todo").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove" }).click();
  await page.getByRole("alertdialog", { name: "Remove Todo?" }).getByRole("button", { name: "Remove" }).click();
  await expect(homeIcon(page, "Todo")).toHaveCount(0);
  await openRecentFiles(page);
  await expect(rows(page)).toHaveCount(0);
  await installByDrop(page);
  await (await openApps(page)).getByRole("button", { name: "Todo", exact: true }).click();
  await expect(appFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
  await expect(appFrame(page).getByText("remember me")).toHaveCount(0);
});
