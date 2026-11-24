// The shell's Share sheet (src/components/ShareSheet.tsx), from Home's file
// menu, against the local cloud: the owner sees people with how they joined,
// makes a link, removes a person (their link is replaced) and revokes a link;
// someone the file is shared with sees who is on it, read-only.
//
// APPOS_SHOTS=<dir> also saves both views there.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dropFile, openMenu, openRecentFiles } from "../e2e/helpers";
import { makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";

const uniq = () => Math.random().toString(36).slice(2, 10);
const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const shots = process.env.APPOS_SHOTS;

async function signIn(page: Page, who: string) {
  await page.goto("/");
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".home")).toBeVisible();
}

async function openShare(page: Page, liveWorker: string) {
  await page.goto("/");
  await openRecentFiles(page);
  await page.locator(`.home .file-row[data-file="${liveWorker}"] .file-row-open`).click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Share…" }).click();
  const sheet = page.getByRole("dialog", { name: "Share" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Share sheet: people and how they joined, a new link, Remove replaces their link, Revoke; read-only for others", async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  if (shots) mkdirSync(shots, { recursive: true });
  const [me, bob, carol] = [`simon-${uniq()}`, `bob-${uniq()}`, `carol-${uniq()}`];
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Board" });
  const mine = await Frame.open(await Shell.as(me), app, "1.0.0");
  const bobF = await Frame.open(await Shell.as(bob, { name: "Bob Builder" }), app, "1.0.0");
  const carolF = await Frame.open(await Shell.as(carol, { name: "Carol Example" }), app, "1.0.0");
  const liveWorker = (await mine.json("/actors/Probe", { method: "POST" })).body.id as string;
  const base = `/actor/${liveWorker}`;
  // Bob joins by an editor link; Carol is added directly.
  const link = (await mine.json(`${base}/_links`, post({ role: "editor" }))).body;
  await bobF.json(`${base}/_join`, post({ key: link.key }));
  await mine.json(`${base}/_members`, post({ user: carol, role: "viewer" }));
  await carolF.json(`${base}/`);

  await signIn(page, me);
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
    { actor: liveWorker },
  );

  const sheet = await openShare(page, liveWorker);
  const people = sheet.getByRole("list", { name: "People" });
  await expect(people.locator(`li[data-user="${bob}"]`)).toContainText("Bob Builder");
  await expect(people.locator(`li[data-user="${bob}"]`)).toContainText(/Joined by Editor link of/);
  await expect(people.locator(`li[data-user="${carol}"]`)).toContainText("Added by the owner");
  await expect(people.locator(`li[data-user="${carol}"]`)).toContainText("Viewer");
  const links = sheet.getByRole("list", { name: "Links" });
  await expect(links.locator(`li[data-link="${link.id}"]`)).toContainText("Expires in 7 days · 1 joined");

  // New viewer link: made, copied, listed.
  await sheet.getByRole("button", { name: "New viewer link" }).click();
  await expect(sheet.getByRole("status")).toContainText("New viewer link copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(new RegExp(`/a/.+/${liveWorker}\\?h=[0-9a-f]+#k=[A-Za-z0-9_-]{32}$`));
  await expect(links.locator("li")).toHaveCount(2);
  if (shots) await page.screenshot({ path: join(shots, "share-sheet-owner.png") });

  // Remove Bob: gone, and the link he came by is replaced (still two live links, the old one not among them).
  await people.locator(`li[data-user="${bob}"]`).getByRole("button", { name: "Remove" }).click();
  await expect(sheet.getByRole("status")).toContainText("The link they joined by was replaced");
  await expect(people.locator(`li[data-user="${bob}"]`)).toHaveCount(0);
  await expect(links.locator(`li[data-link="${link.id}"]`)).toHaveCount(0);
  await expect(links.locator("li")).toHaveCount(2);
  expect((await bobF.json(`${base}/`)).body.error).toBe("not-member");

  // Revoke one: one live link left.
  await links.locator("li").first().getByRole("button", { name: "Revoke" }).click();
  await expect(links.locator("li")).toHaveCount(1);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(sheet).toHaveCount(0);

  // Carol (a viewer) sees who is on it, and nothing to change.
  const carolPage = await context.browser()!.newPage();
  await signIn(carolPage, carol);
  await carolPage.goto("/");
  await dropFile(carolPage, "Board.swbn", app.swbn);
  await expect(carolPage.getByText("Added Board")).toBeVisible();
  await carolPage.goto("/");
  await openRecentFiles(carolPage);
  await carolPage.locator(`.home .file-row[data-file="${liveWorker}"] .file-row-open`).click({ button: "right" });
  await carolPage.getByRole("menu").getByRole("menuitem", { name: "Share…" }).click();
  const theirs = carolPage.getByRole("dialog", { name: "Share" });
  await expect(theirs.getByRole("list", { name: "People" }).locator("li")).toHaveCount(2);
  await expect(theirs).toContainText("Only the owner changes who has access.");
  await expect(theirs.getByRole("button", { name: "Remove" })).toHaveCount(0);
  await expect(theirs.getByRole("list", { name: "Links" })).toHaveCount(0);
  if (shots) await carolPage.screenshot({ path: join(shots, "share-sheet-member.png") });
  await carolPage.close();
});
