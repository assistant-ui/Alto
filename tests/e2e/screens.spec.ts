import { expect, test } from "@playwright/test";
import { join } from "node:path";
import { dropFile, iconlessBundle, installByDrop, homeIcon, clickApp, openApps } from "./helpers";

// Screenshots of the home screen for a visual check. Written to
// SCREENSHOT_DIR (default test-results/screens).
const dir = process.env.SCREENSHOT_DIR ?? "test-results/screens";

for (const colorScheme of ["light", "dark"] as const) {
  for (const [device, viewport] of [
    ["desktop", { width: 1100, height: 640 }],
    ["phone", { width: 390, height: 760 }],
  ] as const) {
    test(`home screen screenshot, ${colorScheme}, ${device}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ colorScheme });
      await page.goto("/");
      await installByDrop(page);
      for (const name of ["Notes", "Weather", "Calendar", "Mail", "Photos"]) {
        await dropFile(page, `${name.toLowerCase()}.wbn`, iconlessBundle(name));
        await openApps(page);
        await expect(homeIcon(page, name)).toBeVisible();
      }
      await expect(page.getByRole("status")).toBeHidden({ timeout: 5000 });
      await page.screenshot({ path: join(dir, `home-${colorScheme}-${device}.png`) });

      if (device === "phone") {
        // Four columns on a phone.
        await openApps(page);
        const tops = await page
          .locator(".home .home-grid > li")
          .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)));
        expect(tops.filter((t) => t === tops[0])).toHaveLength(4);
      }
      if (device === "desktop") {
        await clickApp(page, "Todo", { button: "right" });
        await page.getByRole("menuitem", { name: "App info" }).click();
        await page.screenshot({ path: join(dir, `info-${colorScheme}.png`) });
      }
    });
  }
}
