import { expect, test } from "@playwright/test";
import { DASHBOARD, SANDBOX_ORIGIN_RE, dropFile, iconlessBundle, installByDrop, openApp, appFrame, activeTab, homeIcon, goHome, openApps , clickApp } from "./helpers";

test("runs the todo bundle, its routes survive reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Drag an app file here.")).toBeVisible();
  await installByDrop(page);
  await openApp(page);
  const frame = appFrame(page);

  // Rendered from the bundle; todos.json came through fetch().
  await expect(frame.getByText("Drop a bundle into appOS")).toBeVisible();

  // The app's tab is its only chrome: icon and name, with who it is by,
  // the DID, file and origin in the tooltip. No bar above the app.
  const source = activeTab(page);
  await expect(source).toContainText("Todo");
  await expect(page.locator(".app-bar")).toHaveCount(0);
  await expect(source).toHaveAttribute("data-publisher", "Unsigned");
  const origin = await source.getAttribute("data-sandbox-origin");
  expect(origin).toMatch(SANDBOX_ORIGIN_RE);
  await expect(source).toHaveAttribute(
    "title",
    new RegExp(`^Todo\\nUnsigned\\nDID: did:key:z6Mk\\w+\\nFrom: todo\\.wbn\\nOrigin: ${origin!.replace(/[.]/g, "\\.")}\\nOpened in \\d+ ms`),
  );

  // Lazy route: a separate ES module chunk.
  await frame.getByRole("link", { name: "About" }).click();
  await expect(frame.getByRole("heading", { name: "About" })).toBeVisible();
  await expect(frame.getByText(`Origin: ${origin}`)).toBeVisible();

  // Reload the frame on /about: the service worker serves index.html.
  const appDoc = page.frames().find((f) => f.url().startsWith(origin!))!;
  expect(new URL(appDoc.url()).pathname).toBe("/about");
  await appDoc.evaluate(() => location.reload());
  await expect(frame.getByRole("heading", { name: "About" })).toBeVisible();

  // State written by the app persists on its own origin.
  await frame.getByRole("link", { name: "Todos" }).click();
  await frame.getByLabel("New todo").fill("Written in the sandbox");
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.getByText("Written in the sandbox")).toBeVisible();

  // The dashboard keeps the bundle across a reload of the whole page.
  await page.reload();
  await expect(frame.getByText("Written in the sandbox")).toBeVisible();
  await goHome(page);
  await openApps(page);
  await expect(homeIcon(page, "Todo")).toBeVisible();
});

test("home screen: icon from the manifest, App info and Remove", async ({ page }) => {
  await page.goto("/");
  await installByDrop(page);

  await openApps(page);
  const icon = homeIcon(page, "Todo");
  await expect(icon.locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml;base64,/);

  await icon.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Todo" });
  await expect(menu.getByRole("menuitem")).toHaveText(["New", "App info", "Download", "Remove"]);
  await menu.getByRole("menuitem", { name: "App info" }).click();

  const info = page.getByRole("dialog", { name: "Todo" });
  await expect(info).toBeVisible();
  await expect(info.getByText("todo.wbn")).toBeVisible();
  await expect(info.getByText(/KB$/)).toBeVisible();
  await expect(info.getByText("Unsigned", { exact: true })).toBeVisible();
  await expect(info.getByTestId("unsigned-note")).toHaveText(
    "No publisher signature. appOS signed it on this device so it can run in its own sandbox.",
  );
  await expect(info.getByText(/^did:key:z6Mk\w+$/)).toBeVisible();
  await expect(info.getByText(/^did:key:z6Mk\w+$/)).toHaveAttribute("title", new RegExp(`^Origin: ${SANDBOX_ORIGIN_RE.source.slice(1)}`));
  await expect(info.getByRole("button", { name: "Copy origin" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(info).toBeHidden();

  await clickApp(page, "Todo", { button: "right" });
  await page.getByRole("menuitem", { name: "Remove" }).click();
  // It asks first: the app's data goes too.
  const confirm = page.getByRole("alertdialog", { name: "Remove Todo?" });
  await expect(confirm).toContainText("Its files on this device and their data are deleted.");
  await confirm.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No apps yet. Drag an app file here.")).toBeVisible();
  await openApps(page);
  await expect(icon).toHaveCount(0);
});

test("apps without an icon get a monogram", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "notes.wbn", iconlessBundle("Notes"));
  await expect(page.getByText("Added Notes")).toBeVisible();
  await openApps(page);
  const icon = homeIcon(page, "Notes");
  await expect(icon.locator(".monogram")).toHaveText("N");
  await expect(icon.locator("img")).toHaveCount(0);
});

test("dragging a file shows the drop overlay", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["x"], "a.wbn"));
    window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await expect(page.getByText("Drop to install")).toBeVisible();
});

test("rejects files that are not Web Bundles", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "notes.txt", new TextEncoder().encode("hi"));
  await expect(page.getByRole("status")).toHaveText(/Only app bundles/);
});

test("?install=<url> installs from a URL and opens it", async ({ page }) => {
  await page.goto("/?install=/examples/todo.wbn");
  const url = `${DASHBOARD}/examples/todo.wbn`;
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
  await expect(
    appFrame(page).getByText("Drop a bundle into appOS"),
  ).toBeVisible();
  await expect(activeTab(page)).toHaveAttribute("data-publisher", "Unsigned");
  await expect(activeTab(page)).toHaveAttribute("title", new RegExp(`From: ${url.replace(/[.]/g, "\\.")}`));

  await clickApp(page, "Todo", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  await expect(page.getByRole("dialog").getByText(url)).toBeVisible();
});
