// The shell's Share sheet (src/components/ShareSheet.tsx), from Home's file
// menu, against the local cloud. The owner sees the file's name and its people
// with their handles; invites by handle with Enter (an unknown one is refused
// under the field); changes a role and removes someone from their role menu
// (the link they joined by is replaced); and sets the link with one control:
// edit, copy, view, off. Menus work from the keyboard, and Escape closes a
// menu, not the sheet. Someone the file is shared with sees who is on it,
// read-only.
//
// APPOS_SHOTS=<dir> also saves both views there.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dropFile, openRecentFiles, signInToCloud } from "../e2e/helpers";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const shots = process.env.APPOS_SHOTS;

const signIn = signInToCloud;

/** Adds the app on this page and lists the cloud file in Recent files. */
async function addFile(page: Page, app: { swbn: Uint8Array }, actor: string) {
  await page.goto("/");
  await dropFile(page, "Board.swbn", app.swbn);
  await expect(page.getByText("Added Board")).toBeVisible();
  await page.evaluate(
    ({ actor }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onsuccess = () => {
          const db = open.result;
          const apps = db.transaction("apps").objectStore("apps").getAll();
          apps.onsuccess = () => {
            const a = (apps.result as { id: string; name: string; bundleId: string }[]).find((x) => x.name === "Board")!;
            const put = db.transaction("liveFiles", "readwrite").objectStore("liveFiles").put({ id: "g-team", app: a.id, did: a.bundleId, from: "home", createdAt: Date.now(), kind: "cloud", actor, title: "Team" });
            put.onsuccess = () => resolve();
            put.onerror = () => reject(put.error);
          };
        };
      }),
    { actor },
  );
}

async function openShare(page: Page, liveWorker: string, name: string | RegExp = "Share Team") {
  await page.goto("/");
  await openRecentFiles(page);
  await page.locator(`.home .file-row[data-file="${liveWorker}"] .file-row-open`).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Share…" }).click();
  const sheet = page.getByRole("dialog", { name });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Share sheet: people with handles, invite by handle, role menus, one link control; read-only for others", { tag: "@e2e" }, async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  if (shots) mkdirSync(shots, { recursive: true });
  const [me, bob, carol, dave] = [`simon-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`, `dave-${uniq()}`];
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Board" });
  const mine = await Frame.open(await Shell.as(me), app, "1.0.0");
  const shells = await Promise.all([bob, carol, dave].map((u, i) => Shell.as(u, { name: ["Bob Builder", "Carol Example", "Dave Example"][i] })));
  // Their handles, claimed on a first /me.
  await Promise.all(shells.map((s) => s.fetch("/api/cloud/me")));
  const [bobF, carolF] = await Promise.all(shells.slice(0, 2).map((s) => Frame.open(s, app, "1.0.0")));
  const liveWorker = (await mine.json("/actors/Probe", { method: "POST" })).body.id as string;
  const base = `/actor/${liveWorker}`;
  const liveLinks = async () => ((await mine.json(`${base}/_links`)).body.links as { id: string; role: string; state: string }[]).filter((l) => l.state === "live");
  // Bob joins by an editor link; Carol is added directly.
  const link = (await mine.json(`${base}/_links`, post({ role: "editor" }))).body;
  await bobF.json(`${base}/_join`, post({ key: link.key }));
  await mine.json(`${base}/_members`, post({ user: carol, role: "viewer" }));
  await carolF.json(`${base}/`);

  await signIn(page, me);
  await addFile(page, app, liveWorker);
  // The file's name in my files, which the sheet's title shows.
  const renamed = await page.evaluate(
    ({ did, id }) =>
      fetch("/api/cloud/drive", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "rename", app: did, id, name: "Team" }) }).then((r) => r.status),
    { did: app.did, id: liveWorker },
  );
  expect(renamed).toBe(200);

  const sheet = await openShare(page, liveWorker);
  const people = sheet.getByRole("list", { name: "People" });
  const row = (user: string) => people.locator(`li[data-user="${user}"]`);
  await expect(row(bob)).toContainText("Bob Builder");
  await expect(row(bob)).toContainText(`@${bob}`);
  await expect(row(bob)).toContainText("BB");
  await expect(row(carol).getByRole("button", { name: /role: Viewer/ })).toBeVisible();
  await expect(row(me)).toContainText("Owner");
  await expect(row(me).getByRole("button")).toHaveCount(0);
  // Bob's editor link is live: anyone with the link can edit, and Copy link copies it.
  const access = sheet.getByRole("button", { name: /^Link access/ });
  await expect(access).toHaveAccessibleName("Link access: Anyone with the link can edit");
  await expect(sheet).toContainText("People who open the link join as editors.");
  await sheet.getByRole("button", { name: "Copy link" }).click();
  await expect(sheet.getByRole("status")).toHaveText("Link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`/a/.+/${liveWorker}\\?h=[0-9a-f]+#k=[A-Za-z0-9_-]{32}$`));
  await expect(sheet.locator("select")).toHaveCount(0);

  // An unknown handle: refused under the field, which says so.
  const who = sheet.getByLabel("Invite by handle or appOS ID");
  await who.fill(`@nobody-${uniq()}`);
  await who.press("Enter");
  await expect(sheet.getByRole("alert")).toContainText("No one has the handle");
  await expect(who).toHaveAttribute("aria-invalid", "true");
  await who.fill("");
  await expect(sheet.getByRole("alert")).toHaveCount(0);

  // Invite Dave as a viewer, from the keyboard: the role menu opens on ArrowDown at the current choice.
  const inviteAs = sheet.getByRole("button", { name: /^Invite as/ });
  await inviteAs.focus();
  await page.keyboard.press("ArrowDown");
  const roleMenu = page.getByRole("menu", { name: "Role" });
  await expect(roleMenu.getByRole("menuitemradio", { name: "Editor" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(roleMenu.getByRole("menuitemradio", { name: "Viewer" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(roleMenu).toHaveCount(0);
  await expect(inviteAs).toBeFocused();
  await expect(inviteAs).toHaveText("Viewer");
  await who.fill(`@${dave}`);
  await who.press("Enter");
  await expect(row(dave)).toContainText("Viewer");
  await expect(sheet.getByRole("status")).toHaveText(/^Added .+ as a viewer\.$/);
  await expect(who).toHaveValue("");

  // Carol becomes an editor from her role menu.
  await row(carol).getByRole("button", { name: /role/ }).click();
  await page.getByRole("menu").getByRole("menuitemradio", { name: "Editor" }).click();
  await expect(sheet.getByRole("status")).toHaveText("Carol Example is an editor now.");
  await expect(row(carol).getByRole("button", { name: /role: Editor/ })).toBeVisible();
  expect((await mine.json(`${base}/_members`)).body.roles[carol]).toBe("editor");

  // Escape closes a menu, not the sheet, and gives the focus back to its button.
  const bobRole = row(bob).getByRole("button", { name: /role/ });
  await bobRole.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(sheet).toBeVisible();
  await expect(bobRole).toBeFocused();
  if (shots) await page.screenshot({ path: join(shots, "share-sheet-owner.png") });

  // Remove Bob: gone, and the link he came by is replaced (still one live editor link, not the old one).
  await bobRole.click();
  await page.getByRole("menu").getByRole("menuitem", { name: "Remove" }).click();
  await expect(sheet.getByRole("status")).toContainText("The link they joined by was replaced");
  await expect(row(bob)).toHaveCount(0);
  expect((await bobF.json(`${base}/`)).body.error).toBe("not-member");
  let live = await liveLinks();
  expect(live.map((l) => l.role)).toEqual(["editor"]);
  expect(live[0].id).not.toBe(link.id);

  // Anyone with the link can view: the editor link goes, a viewer link comes.
  await access.click();
  await page.getByRole("menu", { name: "Link access" }).getByRole("menuitemradio", { name: "Anyone with the link can view" }).click();
  await expect(access).toHaveAccessibleName("Link access: Anyone with the link can view");
  await expect(sheet).toContainText("People who open the link join as viewers.");
  live = await liveLinks();
  expect(live.map((l) => l.role)).toEqual(["viewer"]);

  // Only people added: no live link, nothing to copy, and everyone added stays.
  await access.click();
  await page.getByRole("menu", { name: "Link access" }).getByRole("menuitemradio", { name: "Only people added" }).click();
  await expect(access).toHaveAccessibleName("Link access: Only people added");
  await expect(sheet.getByRole("status")).toHaveText("The link is off. People already added keep access.");
  await expect(sheet.getByRole("button", { name: "Copy link" })).toHaveCount(0);
  expect(await liveLinks()).toEqual([]);
  await expect(people.locator("li")).toHaveCount(3);

  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);

  // Carol (an editor, not the owner) sees who is on it, and nothing to change.
  const carolPage = await context.browser()!.newPage();
  await signIn(carolPage, carol);
  await addFile(carolPage, app, liveWorker);
  const theirs = await openShare(carolPage, liveWorker, /^Share /);
  await expect(theirs.getByRole("list", { name: "People" }).locator("li")).toHaveCount(3);
  await expect(theirs).toContainText("Only the owner changes who has access.");
  await expect(theirs.getByRole("button", { name: /role/ })).toHaveCount(0);
  await expect(theirs.getByLabel("Invite by handle or appOS ID")).toHaveCount(0);
  await expect(theirs.getByRole("button", { name: /^Link access/ })).toHaveCount(0);
  if (shots) await carolPage.screenshot({ path: join(shots, "share-sheet-member.png") });
  await carolPage.close();
});
