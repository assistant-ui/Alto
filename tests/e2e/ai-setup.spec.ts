// An app's AI call with no provider set up: the shell itself offers
// "Set up AI", so the app needs no button for it.
import { expect, test } from "@playwright/test";
import { aiProbeWbn } from "./ai-probe";
import { appFrame, dropFile, openApp, openApps } from "./helpers";

test("no AI set up: the shell offers Settings, the app gets not-configured", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "probe.wbn", aiProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "AI Probe", exact: true })).toBeVisible();
  await openApp(page, "AI Probe");
  await appFrame(page).getByRole("button", { name: "Ask" }).click();

  // First the permission, then the setup notice.
  const ask = page.getByTestId("permission-prompt");
  await expect(ask).toContainText("AI Probe wants to use AI");
  await ask.getByRole("button", { name: "Allow", exact: true }).click();

  const setup = page.getByTestId("ai-setup-prompt");
  await expect(setup).toContainText("AI Probe wants to use AI");
  await expect(appFrame(page).locator("#out")).toHaveText(/^not-configured: /);
  await setup.getByRole("button", { name: "Set up AI" }).click();
  await expect(setup).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
});
