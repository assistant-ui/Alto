// Harvest's page in the shell, against the local cloud: an agent posts through the file's webhook URL, and the
// owner triages. Keep goes at once; Park, Kill and putting an item back in New ask why first, and the reason
// shows under the item.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { appFrame, clickApp, dropFile, signInToCloud } from "../e2e/helpers";

const repoRoot = resolve(import.meta.dirname, "../..");
const uniq = () => Math.random().toString(36).slice(2, 10);
let dir: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "harvest-ui-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: other suites build the app at the same time.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_DID: did, APPOS_HARVEST_VERSION: "0.0.4", APPOS_HARVEST_BUILD: "4", APPOS_HARVEST_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "harvest.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("Park and Kill ask for a reason first and show it under the item; Keep goes at once", { tag: "@e2e" }, async ({ page }) => {
  test.setTimeout(120_000);
  await signInToCloud(page, `simon-${uniq()}`);
  await dropFile(page, "harvest.swbn", bundle);
  await expect(page.getByText("Added Harvest")).toBeVisible();
  await clickApp(page, "Harvest");
  const app = appFrame(page);
  await expect(app.getByText("Nothing new.")).toBeVisible();

  // An agent posts through the file's webhook URL, which the page shows once its owner allowed it in appOS's prompt.
  await page.getByRole("dialog", { name: /^Allow connections from the open web to / }).getByRole("button", { name: "Allow", exact: true }).click();
  const url = (await app.locator("code").textContent())!;
  for (const text of ["Search is slow\nOn a board with 5k cards.", "Add dark mode"]) {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
    expect(res.status).toBe(201);
  }
  const filter = (name: string) => app.getByRole("navigation", { name: "Show" }).getByRole("button", { name: new RegExp(`^${name}`) });
  await filter("New").click();
  const item = (title: string) => app.getByRole("article").filter({ hasText: title });
  await expect(item("Search is slow")).toBeVisible();

  // Park: the reason field, its button off until it says something; Escape closes it and nothing changes.
  await item("Search is slow").getByRole("button", { name: "Park", exact: true }).click();
  const reason = item("Search is slow").getByRole("textbox", { name: "Why park it?" });
  await expect(reason).toBeFocused();
  const go = item("Search is slow").getByRole("form").getByRole("button", { name: "Park" });
  await expect(go).toBeDisabled();
  await reason.press("Escape");
  await expect(reason).toBeHidden();
  await item("Search is slow").getByRole("button", { name: "Park", exact: true }).click();
  await reason.fill("   ");
  await expect(go).toBeDisabled();
  await reason.fill("Not this month: the board ships first.");
  await expect(go).toBeEnabled();
  await reason.press("Enter");
  await expect(item("Search is slow")).toBeHidden();

  // Parked, with its reason under it.
  await filter("Parked").click();
  await expect(item("Search is slow").getByText("Park: Not this month: the board ships first.")).toBeVisible();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/harvest-parked.png` });

  // Kill asks too.
  await filter("New").click();
  await item("Add dark mode").getByRole("button", { name: "Kill", exact: true }).click();
  await expect(item("Add dark mode").getByRole("textbox", { name: "Why kill it?" })).toBeVisible();
  if (process.env.APPOS_SHOTS) await page.screenshot({ path: `${process.env.APPOS_SHOTS}/harvest-reason.png` });
  await item("Add dark mode").getByRole("textbox", { name: "Why kill it?" }).fill("We have it already.");
  await item("Add dark mode").getByRole("form").getByRole("button", { name: "Kill" }).click();
  await expect(app.getByText("Nothing new.")).toBeVisible();

  // Keep needs no reason: it goes at once, and keeps the one the item had.
  await filter("Parked").click();
  await item("Search is slow").getByRole("button", { name: "Keep", exact: true }).click();
  await expect(app.getByText("Nothing parked.")).toBeVisible();
  await filter("Kept").click();
  await expect(item("Search is slow").getByText("Park: Not this month: the board ships first.")).toBeVisible();
  // Back in New asks why.
  await item("Search is slow").getByRole("button", { name: "Keep", exact: true }).click();
  await expect(item("Search is slow").getByRole("textbox", { name: "Why put it back in New?" })).toBeVisible();
});
