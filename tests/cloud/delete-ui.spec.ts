// Deleting files from Home (01-spec/01-app-files.md, "Delete"), against the
// local cloud: a cloud file its owner deletes goes to Trash (restore, delete
// now), a file on this device and a workspace go from this device, Cancel
// keeps the file, a file shared with the user is only removed from Home, and
// a delete the host refuses leaves the row with its error. Runs on desktop
// (right-click, the Delete key) and on a phone (long press).
//
// APPOS_SHOTS=<dir> also saves the menu and the confirm there.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dropFile, openMenu, openRecentFiles } from "../e2e/helpers";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const row = (page: Page, key: string) => page.locator(`.home .file-row[data-file="${key}"]`);

async function signIn(page: Page, who: string) {
  await page.goto("/");
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".home")).toBeVisible();
}

async function install(page: Page, name: string, swbn: Uint8Array) {
  await page.goto("/");
  await dropFile(page, `${name}.swbn`, swbn);
  await expect(page.getByText(`Added ${name}`)).toBeVisible();
}

/** Puts a live file in this device's IndexedDB, as opening a file or the picker would. */
const putLiveFile = (page: Page, liveFile: Record<string, unknown>) =>
  page.evaluate(
    (g) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const apps = db.transaction("apps").objectStore("apps").getAll();
          apps.onsuccess = () => {
            const app = (apps.result as { id: string; name: string; bundleId: string }[]).find((a) => a.name === g.appName)!;
            const { appName: _, ...rest } = g;
            const put = db.transaction("liveFiles", "readwrite").objectStore("liveFiles").put({ app: app.id, did: app.bundleId, from: "home", createdAt: Date.now(), ...rest });
            put.onsuccess = () => resolve();
            put.onerror = () => reject(put.error);
          };
        };
      }),
    liveFile,
  );

const shots = process.env.APPOS_SHOTS;

test("delete from Home: Trash for cloud files, this device's files, a workspace, Cancel, shared files and a refusal", async ({ page, isMobile }) => {
  test.setTimeout(120_000);
  const form = isMobile ? "phone" : "desktop";
  if (shots) mkdirSync(shots, { recursive: true });
  const me = `simon-${uniq()}`;
  const other = `lois-${uniq()}`;
  const probe = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Board" });
  const local = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Notes", classes: [] });

  // My cloud files, one shared with me, and one of someone else's this device remembers.
  const mine = await Frame.open(await Shell.as(me), probe, "1.0.0");
  const theirs = await Frame.open(await Shell.as(other), probe, "1.0.0");
  const make = async (f: Frame) => (await f.json("/actors/Probe", { method: "POST" })).body.id as string;
  const [plan, sketch, ws1, ws2, ws3, ws4] = [await make(mine), await make(mine), await make(mine), await make(mine), await make(mine), await make(mine)];
  const shared = await make(theirs);
  const foreign = await make(theirs);
  await theirs.json(`/actor/${shared}/_members`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: me, role: "editor" }) });

  await signIn(page, me);
  await install(page, "Board", probe.swbn);
  await install(page, "Notes", local.swbn);
  await putLiveFile(page, { id: "g-plan", kind: "cloud", actor: plan, title: "Plan", appName: "Board", openedAt: Date.now() });
  await putLiveFile(page, { id: "g-foreign", kind: "cloud", actor: foreign, title: "Their board", appName: "Board" });
  await putLiveFile(page, { id: "g-ws", kind: "cloud", actors: [ws1, ws2], title: "Board workspace", appName: "Board" });
  await putLiveFile(page, { id: "g-sep", kind: "cloud", actors: [ws3, ws4], title: "Two boards", appName: "Board" });
  await putLiveFile(page, { id: "g-note", kind: "local", title: "Groceries", appName: "Notes" });
  await page.goto("/");
  await openRecentFiles(page);
  for (const k of [plan, sketch, shared, "g-foreign", "g-ws", "g-sep", "g-note"]) await expect(row(page, k === "g-foreign" ? foreign : k)).toBeVisible();
  for (const k of [ws3, ws4]) await expect(row(page, k)).toHaveCount(0);

  /** Opens a file's menu the way this form factor does. */
  const menuOf = async (key: string) => {
    const open = row(page, key).locator(".file-row-open");
    if (isMobile) {
      const box = (await open.boundingBox())!;
      const at = { pointerType: "touch", isPrimary: true, clientX: box.x + 40, clientY: box.y + box.height / 2, bubbles: true };
      await open.dispatchEvent("pointerdown", at);
      await page.waitForTimeout(650);
      await open.dispatchEvent("pointerup", at);
    } else await open.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    return menu;
  };
  const confirm = page.getByRole("alertdialog");

  // Cancel keeps it. Cancel is the default.
  let menu = await menuOf(plan);
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toBeVisible();
  if (shots) await page.screenshot({ path: join(shots, `delete-menu-${form}.png`) });
  await menu.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(confirm.getByRole("heading")).toHaveText("Move Plan to Trash?");
  await expect(confirm).toContainText("It's deleted for good after 30 days. This removes it from appOS cloud for everyone who has access.");
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  if (shots) await page.screenshot({ path: join(shots, `delete-confirm-${form}.png`) });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, plan)).toBeVisible();
  expect((await mine.json("/actors")).body.actors.map((a: { id: string }) => a.id)).toContain(plan);

  // A cloud file: to Trash (on desktop with the Delete key), off Home.
  if (isMobile) await (await menuOf(plan)).getByRole("menuitem", { name: "Delete…" }).click();
  else {
    await row(page, plan).locator(".file-row-open").press("Delete");
  }
  await confirm.getByRole("button", { name: "Move to Trash" }).click();
  await expect(row(page, plan)).toHaveCount(0);
  expect((await mine.json("/trash")).body.actors.map((a: { id: string; title?: string }) => [a.id, a.title])).toEqual([[plan, "Plan"]]);

  // Trash: days left, Restore brings it back with its title.
  await page.locator(".home").getByRole("button", { name: "Trash" }).click();
  const trash = page.getByRole("dialog", { name: "Trash" });
  await expect(trash.locator(`li[data-file="${plan}"]`)).toContainText("Plan");
  await expect(trash.locator(`li[data-file="${plan}"]`)).toContainText("30 days left");
  if (shots) await page.screenshot({ path: join(shots, `trash-${form}.png`) });
  await trash.getByRole("button", { name: "Restore" }).click();
  await expect(row(page, plan)).toContainText("Plan");
  await page.keyboard.press("Escape");

  // Delete now: gone for good.
  await (await menuOf(sketch)).getByRole("menuitem", { name: "Delete…" }).click();
  await confirm.getByRole("button", { name: "Move to Trash" }).click();
  await expect(row(page, sketch)).toHaveCount(0);
  await page.locator(".home").getByRole("button", { name: "Trash" }).click();
  await trash.getByRole("button", { name: "Delete now" }).click();
  await expect(confirm.getByRole("heading")).toHaveText("Delete Board now?");
  await confirm.getByRole("button", { name: "Delete now" }).click();
  await expect(page.locator(".home").getByRole("button", { name: "Trash" })).toHaveCount(0);
  expect((await mine.json("/trash")).body.actors).toEqual([]);
  expect((await mine.rpc(`/actor/${sketch}`, "identity")).error).toBe("no-actor");

  // A file on this device.
  await (await menuOf("g-note")).getByRole("menuitem", { name: "Delete…" }).click();
  await expect(confirm.getByRole("heading")).toHaveText("Delete Groceries?");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row(page, "g-note")).toHaveCount(0);

  // A workspace: only it goes; its files stay on their host.
  await (await menuOf("g-ws")).getByRole("menuitem", { name: "Delete…" }).click();
  await expect(confirm).toContainText("Only the workspace goes. Its 2 files stay on their hosts.");
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row(page, "g-ws")).toHaveCount(0);
  await expect(row(page, ws1)).toBeVisible();
  await expect(row(page, ws2)).toBeVisible();

  // Separate: no confirm; each of its files is on Home again, the workspace is gone, and the files are untouched.
  const sep = await menuOf("g-sep");
  if (shots) await page.screenshot({ path: join(shots, `separate-menu-${form}.png`) });
  await sep.getByRole("menuitem", { name: "Separate" }).click();
  if (shots) await page.screenshot({ path: join(shots, `separate-done-${form}.png`) });
  await expect(row(page, "g-sep")).toHaveCount(0);
  await expect(row(page, ws3)).toBeVisible();
  await expect(row(page, ws4)).toBeVisible();
  expect((await mine.json("/actors")).body.actors.map((a: { id: string }) => a.id)).toEqual(expect.arrayContaining([ws3, ws4]));

  // Shared with me: Remove from Home, no Delete. It stays for its owner.
  menu = await menuOf(shared);
  await expect(menu.getByRole("menuitem", { name: "Delete…" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Remove from Home" }).click();
  await expect(row(page, shared)).toHaveCount(0);
  await page.reload();
  await openRecentFiles(page);
  await expect(row(page, plan)).toBeVisible();
  await expect(row(page, shared)).toHaveCount(0);
  expect((await theirs.json("/actors")).body.actors.map((a: { id: string }) => a.id)).toContain(shared);

  // Someone else's file the host refuses to delete: the error under it, and it stays.
  await (await menuOf(foreign)).getByRole("menuitem", { name: "Delete…" }).click();
  await confirm.getByRole("button", { name: "Move to Trash" }).click();
  await expect(row(page, foreign).getByRole("alert")).toHaveText("Only the file's owner can delete it.");
  await expect(row(page, foreign)).toBeVisible();
  if (shots) await page.screenshot({ path: join(shots, `delete-refused-${form}.png`) });
  expect((await theirs.json("/actors")).body.actors.map((a: { id: string }) => a.id)).toContain(foreign);
});
