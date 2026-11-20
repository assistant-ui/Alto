// The App Store on the hosted dashboard (wrangler dev, mock accounts): hidden
// signed out and outside the assistant-ui organization, there for members,
// and Riff adds from it. alice is a member, bob is not (mock-accounts.ts).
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
  await page.waitForResponse((r) => r.url().endsWith("/apps/catalog.json"));
  await expect(await storeIcon(page)).toHaveCount(0);
});

test("outside the organization, Home has no App Store", async ({ page }) => {
  await signIn(page, "bob");
  await page.reload();
  await page.waitForResponse((r) => r.url().endsWith("/apps/catalog.json"));
  await expect(await storeIcon(page)).toHaveCount(0);
});

test("a member sees the App Store and adds Riff", async ({ page }) => {
  await signIn(page, "alice");
  await expect(await storeIcon(page)).toBeVisible();
  await (await storeIcon(page)).click();
  const store = page.locator(".app-pane.active.store-pane");
  const riff = store.locator(".store-row", { hasText: "Riff" });
  await expect(riff).toBeVisible();
  await expect(riff).toContainText("Settings → AI & voice");
  await store.getByRole("button", { name: "Get Riff" }).click();
  await expect(store.getByRole("button", { name: "Open Riff" })).toBeVisible({ timeout: 30_000 });
});
