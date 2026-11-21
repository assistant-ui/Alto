// The App Store on the hosted dashboard (wrangler dev, mock accounts): hidden
// signed out and for anyone without an @assistant-ui.com account, there for
// those, and Riff adds from it. alice signs in as alice@assistant-ui.com; bob
// has another email; carol is in the assistant-ui organization with another
// email, which isn't enough (mock-accounts.ts).
import { expect, test, type Page } from "@playwright/test";
import { goHome, openMenu } from "../e2e/helpers";

/** The App Store on Home (goes Home first). */
const storeIcon = async (page: Page) => (await goHome(page), page.locator(".home").getByRole("button", { name: "App Store", exact: true }));

async function signIn(page: Page, who: string) {
  await page.goto("/");
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".home")).toBeVisible();
  await expect((await openMenu(page)).getByTestId("account-name")).toBeVisible();
  await page.keyboard.press("Escape");
}

test("signed out, Home has no App Store", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".home")).toBeVisible();
  // Let the catalog check settle.
  expect((await page.waitForResponse((r) => r.url().endsWith("/apps/catalog.json"))).status()).toBe(401);
  await expect(await storeIcon(page)).toHaveCount(0);
});

for (const who of ["bob", "carol"]) {
  test(`without an assistant-ui.com account (${who}), Home has no App Store and the catalog is refused`, async ({ page }) => {
    await signIn(page, who);
    await page.reload();
    const res = await page.waitForResponse((r) => r.url().endsWith("/apps/catalog.json"));
    expect(res.status()).toBe(403);
    await expect(await storeIcon(page)).toHaveCount(0);
    // Store-only apps are refused too; install links to public apps still work.
    expect((await page.request.get("/apps/indexical/updates.json")).status()).toBe(403);
    expect((await page.request.get("/apps/docs/updates.json")).status()).toBe(200);
  });
}

test("an assistant-ui.com account sees the App Store, with Indexical, and adds Riff", async ({ page }) => {
  await signIn(page, "alice");
  await expect(await storeIcon(page)).toBeVisible();
  await (await storeIcon(page)).click();
  const store = page.locator(".app-pane.active.store-pane");
  const riff = store.locator(".store-row", { hasText: "Riff" });
  await expect(riff).toBeVisible();
  await expect(riff).toContainText("Settings → AI & voice");
  await expect(store.locator(".store-row", { hasText: "Indexical" })).toBeVisible();
  await store.getByRole("button", { name: "Get Riff" }).click();
  await expect(store.getByRole("button", { name: "Open Riff" })).toBeVisible({ timeout: 30_000 });
});
