// The Share sheet's connected agents (src/components/ShareSheet.tsx, docs/oauth.md), against the local cloud: the
// owner sees each agent people let act in the file ("Claude Code · MCP · since 5:40"), whose it is, and revokes one;
// its token is refused from then on. Runs on a phone too (playwright.cloud.config.ts, "phone").
//
// APPOS_SHOTS=<dir> also saves the sheet there, light and dark.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { dropFile, openRecentFiles, signInToCloud } from "../e2e/helpers";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { clientDoc, connect, post, uniq } from "./agent";

const shots = process.env.APPOS_SHOTS;

/** Adds the app on this page and lists the cloud file in Recent files, titled "Team" (as share-sheet-ui.spec.ts). */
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

async function openShare(page: Page, liveWorker: string, isMobile: boolean) {
  await page.goto("/");
  await openRecentFiles(page);
  const open = page.locator(`.home .file-row[data-file="${liveWorker}"] .file-row-open`);
  if (isMobile) {
    const box = (await open.boundingBox())!;
    const at = { pointerType: "touch", isPrimary: true, clientX: box.x + 40, clientY: box.y + box.height / 2, bubbles: true };
    await open.dispatchEvent("pointerdown", at);
    await page.waitForTimeout(650);
    await open.dispatchEvent("pointerup", at);
  } else await open.click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Share…" }).click();
  const sheet = page.getByRole("dialog", { name: /^Share/ });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("Connected agents: the owner sees each one and whose it is, and Revoke ends it", { tag: ["@e2e", "@phone"] }, async ({ page, isMobile }, info) => {
  test.setTimeout(120_000);
  const me = `simon-${uniq()}`;
  const bob = `bob-${uniq()}`;
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Board", appos: { mcp: true } });
  const myShell = await Shell.as(me);
  const mine = await Frame.open(myShell, app, "1.0.0");
  const bobShell = await Shell.as(bob, { name: "Bob Builder" });
  await bobShell.fetch("/api/cloud/me");
  const id = (await mine.json(`/actors/Probe?name=Team`, { method: "POST" })).body.id as string;
  const liveWorker = `/actor/${id}`;
  expect((await mine.json(`${liveWorker}/claims`)).status).toBe(200);
  await mine.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
  await (await Frame.open(bobShell, app, "1.0.0")).json(`${liveWorker}/claims`);
  const handle = (await (await myShell.fetch("/api/cloud/actors")).json()).handle as string;
  const fileUrl = `${DASHBOARD}/${handle}/Team`;
  const claude = await connect(myShell, `${fileUrl}/mcp`, await clientDoc({}, "Claude Code"));
  const bobs = await connect(bobShell, fileUrl, await clientDoc({}, "Cursor"));

  await signInToCloud(page, me);
  await addFile(page, app, id);
  const sheet = await openShare(page, id, isMobile);
  const agents = sheet.getByRole("list", { name: "Connected agents" });
  await expect(agents.getByRole("listitem")).toHaveCount(2);
  await expect(agents.getByRole("listitem").filter({ hasText: "Claude Code" })).toContainText(/MCP · since/);
  await expect(agents.getByRole("listitem").filter({ hasText: "Cursor" })).toContainText("Bob Builder's");
  if (shots) {
    mkdirSync(shots, { recursive: true });
    const tag = info.project.name === "phone" ? "phone" : "desktop";
    await page.screenshot({ path: join(shots, `agents-${tag}-light.png`) });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: join(shots, `agents-${tag}-dark.png`) });
    await page.emulateMedia({ colorScheme: "light" });
  }
  // Revoke Bob's: gone from the list, and his token is nothing at the file.
  await agents.getByRole("button", { name: "Revoke Cursor" }).click();
  await expect(agents.getByRole("listitem")).toHaveCount(1);
  await expect(sheet.getByRole("status")).toContainText("Cursor can no longer act in this file.");
  expect((await fetch(`${fileUrl}/caller`, { headers: { authorization: `Bearer ${bobs.access}` } })).status).toBe(401);
  expect((await fetch(`${fileUrl}/mcp`, { headers: { authorization: `Bearer ${claude.access}` } })).status).toBe(200);
});
