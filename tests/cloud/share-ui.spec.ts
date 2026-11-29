// Sharing a canvas frame end to end: the owner's canvas (with the desktop
// bridge mocked) shares a frame, a guest opens the link in another browser,
// cursors go both ways, edit access lets the guest add a note, and a
// simulated guest joins. Screenshots go to SCREENSHOT_DIR.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mockBridge, useCanvasLayout } from "../e2e/desktop-mock";
import { auiToken } from "./client";

const dir = process.env.SCREENSHOT_DIR ?? "test-results/screens";

async function signedIn(ctx: BrowserContext, sub: string) {
  await ctx.addCookies([{ name: "aui-appos-test.at", value: await auiToken(sub), domain: "localhost", path: "/" }]);
}

async function drawFrame(page: Page) {
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.keyboard.press("r");
  const x = box.x + 200;
  const y = box.y + 140;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 300, y + 200, { steps: 6 });
  await page.mouse.move(x + 520, y + 360, { steps: 6 });
  await page.mouse.up();
  return { x, y, w: 520, h: 360 };
}

test("share a frame, see it live, point and edit, and simulate a guest", { tag: "@e2e" }, async ({ browser }) => {
  const ownerCtx = await browser.newContext();
  await signedIn(ownerCtx, "alice");
  const owner = await ownerCtx.newPage();
  await mockBridge(owner);
  await owner.goto("/");
  await useCanvasLayout(owner);
  const f = await drawFrame(owner);

  // Right-click inside the frame: Share…
  await owner.mouse.click(f.x + 100, f.y + 100, { button: "right" });
  await owner.getByRole("menuitem", { name: "Share…" }).click();
  const sheet = owner.getByTestId("share-sheet");
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: /Can view/ }).click();
  await sheet.getByRole("button", { name: "Create link" }).click();
  const link = await sheet.getByLabel("Link").inputValue();
  expect(link).toMatch(/\/share\/[A-Za-z0-9_-]{22}#k=[A-Za-z0-9_-]{43}$/);
  await expect(sheet.getByText("Live", { exact: true })).toBeVisible();

  // A guest, signed out, in another browser.
  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  await guest.goto(link);
  await expect(guest.getByTestId("share-viewer")).toBeVisible();
  await expect(guest.locator(".canvas-notes .note-rect")).toHaveCount(1);
  await expect(guest.getByTestId("share-access")).toHaveText("View only");
  await guest.getByLabel("Your name").fill("Bea");
  await expect(sheet.getByText("Bea")).toBeVisible();

  // Cursors both ways.
  const gbox = (await guest.locator(".canvas-notes .note-rect").boundingBox())!;
  await guest.mouse.move(gbox.x + gbox.width / 2, gbox.y + gbox.height / 2, { steps: 4 });
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(owner.locator(".share-cursor", { hasText: "Bea" })).toBeVisible();
  await owner.mouse.move(f.x + 300, f.y + 200, { steps: 4 });
  await expect(guest.locator(".share-cursor")).toBeVisible();

  // View only: a double-click adds nothing.
  await guest.mouse.dblclick(gbox.x + 60, gbox.y + 60);
  await expect(guest.locator(".share-text-input")).toHaveCount(0);

  // Edit access, switched live: the guest's note lands on the owner's canvas.
  await owner.getByTestId("share-badge").click();
  await sheet.getByRole("radio", { name: /Can edit/ }).click();
  await expect(guest.getByTestId("share-access")).toHaveText("Can edit");
  await sheet.getByRole("button", { name: "Done" }).click();
  await guest.mouse.dblclick(gbox.x + 60, gbox.y + 60);
  await guest.locator(".share-text-input").fill("from Bea");
  await guest.keyboard.press("Enter");
  await expect(owner.locator(".canvas-notes .note-text", { hasText: "from Bea" })).toBeVisible();
  await expect(guest.locator(".canvas-notes .note-text", { hasText: "from Bea" })).toBeVisible();

  // Demo mode: a simulated guest joins and says hi (no windows in the frame).
  await owner.getByTestId("share-badge").click();
  await sheet.getByRole("button", { name: "Simulate guest" }).click();
  await expect(owner.locator(".share-cursor", { hasText: "Alex" })).toBeVisible();
  await expect(guest.locator(".share-cursor", { hasText: "Alex" })).toBeVisible();
  await expect(owner.locator(".canvas-notes .note-text", { hasText: "hi 👋" })).toBeVisible({ timeout: 15_000 });
  await expect(guest.locator(".canvas-notes .note-text", { hasText: "hi 👋" })).toBeVisible();
  await owner.screenshot({ path: `${dir}/share-owner.png` });
  await guest.screenshot({ path: `${dir}/share-guest.png` });

  // Stop sharing: the guest is told.
  await owner.getByTestId("share-badge").click();
  await sheet.getByRole("button", { name: "Stop sharing" }).click();
  await expect(guest.getByText("Sharing ended")).toBeVisible();
  await ownerCtx.close();
  await guestCtx.close();
});
