import { expect, test, type Page } from "@playwright/test";
import { join, resolve } from "node:path";
import { dropFile, homeIcon, iconlessBundle, installByDrop, openLauncher, openMenu, placeWindow, clickApp, openApps } from "./helpers";
import { mockBridge, useCanvasLayout } from "./desktop-mock";

// The canvas layout (src/canvas): open apps as windows on a zoomable plane,
// Home as a launcher over it. Desktop only (View → Canvas in the menu bar),
// so these run with the desktop bridge mocked. Screenshots go to
// SCREENSHOT_DIR (default test-results/screens).
const dir = process.env.SCREENSHOT_DIR ?? "test-results/screens";
const DRAW = resolve(import.meta.dirname, "../../examples/draw.swbn");

const world = (page: Page) => page.getByTestId("canvas-world");
const win = (page: Page, name: string) => page.locator(`.canvas-window[aria-label="${name}"]`);

/** The camera, read back from the world's CSS transform. */
async function camera(page: Page) {
  const t = await world(page).evaluate((el) => (el as HTMLElement).style.transform);
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t);
  if (!m) throw new Error(`no camera in ${t}`);
  return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) };
}

/** A point on bare canvas (no window, toolbar or minimap). */
async function emptyPoint(page: Page) {
  const p = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="canvas"]')!;
    const box = canvas.getBoundingClientRect();
    for (let y = box.top + 10; y < box.bottom - 10; y += 20) {
      for (let x = box.left + 10; x < box.right - 130; x += 20) {
        const el = document.elementFromPoint(x, y);
        const el2 = document.elementFromPoint(x + 110, y + 70);
        const bare = (e: Element | null) => e === canvas || !!e?.classList.contains("canvas-world");
        if (bare(el) && bare(el2)) return { x, y };
      }
    }
    return null;
  });
  if (!p) throw new Error("no bare canvas on screen");
  return p;
}

async function settle(page: Page) {
  await expect(world(page)).not.toHaveClass(/flying/);
}

async function useCanvas(page: Page) {
  await useCanvasLayout(page);
  await expect(page.getByTestId("canvas")).toBeVisible();
  await settle(page);
}

/** Opens `name` from the launcher: a click places it, or it is drawn from `rect` (screen px). */
async function openOnCanvas(page: Page, name: string, rect?: { x: number; y: number; w: number; h: number }) {
  await settle(page);
  await openLauncher(page);
  await clickApp(page, name);
  await expect(page.getByRole("dialog", { name: "Launcher" })).toBeHidden();
  if (!rect) await placeWindow(page);
  else {
    await expect(page.getByTestId("place-tool")).toBeVisible();
    await page.mouse.move(rect.x, rect.y);
    await page.mouse.down();
    await page.mouse.move(rect.x + rect.w, rect.y + rect.h, { steps: 4 });
    await page.mouse.up();
  }
  await expect(win(page, name)).toBeVisible();
  await expect(win(page, name).locator("iframe.app-frame.loaded")).toBeVisible({ timeout: 15_000 });
  await settle(page);
}

test("canvas: toggle, open an app as a window, pan, zoom, and it all persists", async ({ page }) => {
  await mockBridge(page);
  await page.goto("/");
  await installByDrop(page);
  await useCanvas(page);
  // Full-window: no header; the appOS button opens the launcher instead.
  await expect(page.locator(".shell .header")).toHaveCount(0);
  await expect(page.locator(".canvas-home")).toBeVisible();
  expect(await page.evaluate(() => window.__desktop.layouts.at(-1))).toBe("canvas");

  await openOnCanvas(page, "Todo");
  // The focused window's frame takes input: the app works inside it.
  const todo = page.frameLocator('.canvas-window[aria-label="Todo"] iframe.app-frame');
  await expect(todo.getByRole("button", { name: "Add" })).toBeVisible();

  // Drag on empty canvas pans.
  const before = await camera(page);
  const vp = (await page.getByTestId("canvas").boundingBox())!;
  const bare = await emptyPoint(page);
  await page.mouse.move(bare.x, bare.y);
  await page.mouse.down();
  await page.mouse.move(bare.x + 100, bare.y + 60, { steps: 5 });
  await page.mouse.up();
  const panned = await camera(page);
  expect(panned.x).toBeCloseTo(before.x + 100, 0);
  expect(panned.y).toBeCloseTo(before.y + 60, 0);

  // Ctrl+wheel (a trackpad pinch) zooms at the pointer.
  await page.mouse.move(vp.x + 10, vp.y + 10);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 200);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await camera(page)).z).toBeLessThan(panned.z);
  const zoomed = await camera(page);

  // Plain wheel pans; a zoomed-out canvas shields every frame.
  await page.mouse.wheel(40, 0);
  await expect.poll(async () => (await camera(page)).x).toBeCloseTo(zoomed.x - 40, 0);

  // Move the window by its title bar.
  const title = win(page, "Todo").locator(".canvas-window-title");
  const tb = (await title.boundingBox())!;
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2);
  await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2 + 50, tb.y + tb.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  const rect = await page.evaluate(() => JSON.parse(localStorage.getItem("appos:canvas") ?? "{}"));
  expect(rect).toBeTruthy();

  // Reload: the layout, the window and the camera come back.
  await page.waitForTimeout(300); // the debounced write
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("appos:canvas")!));
  const cam = await camera(page);
  await page.reload();
  await expect(win(page, "Todo")).toBeVisible();
  const after = await camera(page);
  expect(after.z).toBeCloseTo(cam.z, 3);
  const reloaded = await page.evaluate(() => JSON.parse(localStorage.getItem("appos:canvas")!));
  const todoId = Object.keys(saved.windows).find((id) => id !== "home")!;
  expect(reloaded.windows[todoId].x).toBeCloseTo(saved.windows[todoId].x, 3);
  expect(reloaded.windows[todoId].y).toBeCloseTo(saved.windows[todoId].y, 3);

  // Back to tabs (View → Tabs): the app is a tab again, under the header.
  await page.evaluate(() => window.__viewLayout("tabs"));
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  await expect(page.locator(".shell .header")).toBeVisible();
  expect(await page.evaluate(() => window.__desktop.layouts.at(-1))).toBe("tabs");
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(1);
});

test("canvas: keys and fit, with screenshots", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBridge(page);
  await page.goto("/");
  await installByDrop(page);
  await installByDrop(page, DRAW, "Draw");
  await dropFile(page, "notes.wbn", iconlessBundle("Notes"));
  await openApps(page);
  await expect(homeIcon(page, "Notes")).toBeVisible();
  await useCanvas(page);
  // Drawn side by side.
  const vp0 = (await page.getByTestId("canvas").boundingBox())!;
  for (const [i, name] of ["Todo", "Draw", "Notes"].entries()) {
    await openOnCanvas(page, name, { x: vp0.x + 60 + i * 460, y: vp0.y + 200, w: 400, h: 320 });
  }
  await expect(page.locator(".canvas-window")).toHaveCount(3);

  // 0 fits every window.
  await page.locator(".canvas-toolbar").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("0");
  await settle(page);
  const all = await camera(page);
  // Every window is on screen.
  const vp = (await page.getByTestId("canvas").boundingBox())!;
  for (const w of await page.locator(".canvas-window").all()) {
    const b = (await w.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(vp.x);
    expect(b.x + b.width).toBeLessThanOrEqual(vp.x + vp.width);
  }
  await page.screenshot({ path: join(dir, "canvas-3-windows.png") });

  // - zooms out further.
  await page.keyboard.press("-");
  await settle(page);
  expect((await camera(page)).z).toBeLessThan(all.z);
  await page.keyboard.press("-");
  await settle(page);
  await page.screenshot({ path: join(dir, "canvas-zoomed-out.png") });

  // Double-click a title bar zooms to that window.
  await win(page, "Draw").locator(".canvas-window-name").dblclick();
  await settle(page);
  expect((await camera(page)).z).toBeGreaterThan(all.z);
  await expect(page).toHaveURL(/\/apps\//);
  await page.screenshot({ path: join(dir, "canvas-one-window.png") });

  await page.emulateMedia({ colorScheme: "dark" });
  // Draw's window has the keyboard now; the canvas gets it back from its toolbar.
  await page.locator(".canvas-toolbar").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("0");
  await settle(page);
  await page.screenshot({ path: join(dir, "canvas-dark.png") });
});

test("canvas: the launcher searches Home, opens at the viewport centre, and keys drive it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBridge(page);
  await page.goto("/");
  await installByDrop(page);
  await installByDrop(page, DRAW, "Draw");
  await useCanvas(page);

  // Cmd+K opens it; typing filters Home; Enter opens the first match.
  await page.getByTestId("canvas").focus();
  await page.keyboard.press("ControlOrMeta+k");
  const launcher = page.getByRole("dialog", { name: "Launcher" });
  await expect(launcher).toBeVisible();
  await expect(launcher.getByRole("searchbox")).toBeFocused();
  await expect(launcher.getByRole("button", { name: "Recent files", exact: true })).toBeVisible();
  await expect(launcher.getByRole("button", { name: "Draw", exact: true })).toBeVisible();
  await page.screenshot({ path: join(dir, "canvas-launcher.png"), animations: "disabled" });
  await page.keyboard.type("dra");
  const found = launcher.locator(".home .app-grid");
  await expect(found.getByRole("button", { name: "Todo", exact: true })).toHaveCount(0);
  await expect(found.getByRole("button", { name: "Draw", exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(launcher).toBeHidden();
  await placeWindow(page);
  await expect(win(page, "Draw").locator("iframe.app-frame.loaded")).toBeVisible({ timeout: 15_000 });
  // Centred on where the viewport was.
  await settle(page);
  const vp = (await page.getByTestId("canvas").boundingBox())!;
  const box = (await win(page, "Draw").boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - (vp.x + vp.width / 2))).toBeLessThan(40);

  // Escape closes it; arrows move between the items.
  await page.getByTestId("canvas").focus();
  await page.keyboard.press("ControlOrMeta+k");
  await expect(launcher).toBeVisible();
  // The Recent files button, then the apps. The grid shows once, whole: the
  // installed apps never land ahead of the built-ins under the arrow keys.
  const items = launcher.locator(".home-view, .app-icon");
  await expect(items.first()).toHaveText("Recent files");
  await expect(items.nth(1)).toBeVisible();
  expect(await items.nth(1).locator(".app-label").textContent()).toBe("Todo");
  await page.keyboard.press("ArrowDown");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(launcher).toBeHidden();

  // A double-click on empty canvas writes text there instead.
  const bare = await emptyPoint(page);
  await page.mouse.dblclick(bare.x + 110, bare.y + 70);
  await expect(page.getByTestId("note-editor")).toBeFocused();
  await expect(launcher).toBeHidden();
  await page.keyboard.press("Escape");

  // The appOS menu is in the launcher.
  await openLauncher(page);
  await launcher.getByRole("button", { name: "appOS menu" }).click();
  await expect(page.getByRole("menu", { name: "appOS" }).getByRole("menuitem", { name: "Dev" })).toBeVisible();
});

test("canvas: a pick is drawn where it goes; a click opens it at its default size; the view stays", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBridge(page);
  await page.goto("/");
  await installByDrop(page);
  await useCanvas(page);
  const cam = await camera(page);
  const vp = (await page.getByTestId("canvas").boundingBox())!;
  const tool = page.getByTestId("place-tool");

  // Escape cancels: no window, no tab.
  await openLauncher(page);
  await clickApp(page, "Todo");
  await expect(tool).toBeVisible();
  await expect(tool.getByRole("status")).toContainText("Draw where Todo should go");
  await page.keyboard.press("Escape");
  await expect(tool).toBeHidden();
  await expect(page.locator(".canvas-window")).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/apps\//);

  // Drag: the window fills the drawn rect (title bar included).
  await openLauncher(page);
  await clickApp(page, "Todo");
  await expect(tool).toBeVisible();
  const a = { x: vp.x + 300, y: vp.y + 200 };
  const b = { x: a.x + 520, y: a.y + 360 };
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await expect(page.getByTestId("place-preview")).toContainText("Todo");
  await page.screenshot({ path: join(dir, "canvas-place-drawing.png") });
  await page.mouse.up();
  await expect(tool).toBeHidden();
  const todo = win(page, "Todo");
  await expect(todo.locator("iframe.app-frame.loaded")).toBeVisible({ timeout: 15_000 });
  const title = (await todo.locator(".canvas-window-title").boundingBox())!;
  const body = (await todo.boundingBox())!;
  expect(Math.abs(body.x - a.x)).toBeLessThan(2);
  expect(Math.abs(body.x + body.width - b.x)).toBeLessThan(2);
  expect(Math.abs(title.y - a.y)).toBeLessThan(2);
  expect(Math.abs(body.y + body.height - b.y)).toBeLessThan(2);
  expect(await camera(page)).toEqual(cam);

  // A click: the default size, centred on it.
  await openLauncher(page);
  await clickApp(page, "Terminal");
  const at = { x: vp.x + vp.width - 500, y: vp.y + vp.height / 2 };
  await placeWindow(page, at);
  const term = win(page, "Terminal");
  await expect(term).toBeVisible();
  const tb = (await term.boundingBox())!;
  expect(tb.width).toBeCloseTo(900 * cam.z, 0);
  expect(Math.abs(tb.x + tb.width / 2 - at.x)).toBeLessThan(2);
  expect(await camera(page)).toEqual(cam);
});

test("canvas: the web has tabs only, even with a saved canvas layout", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("appos:layout", "canvas"));
  await page.goto("/");
  await expect(page.locator(".shell .header")).toBeVisible();
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  const menu = await openMenu(page);
  await expect(menu.getByRole("menuitem", { name: /Layout/ })).toHaveCount(0);
});

test("canvas: Desktop builds without the View menu switch from appOS's menu", async ({ page }) => {
  await mockBridge(page, { view: false });
  await page.goto("/");
  let menu = await openMenu(page);
  await menu.getByRole("menuitem", { name: "Layout: Tabs" }).click();
  await expect(page.getByTestId("canvas")).toBeVisible();
  // Back from the launcher's appOS menu.
  const launcher = await openLauncher(page);
  await launcher.getByRole("button", { name: "appOS menu" }).click();
  menu = page.getByRole("menu", { name: "appOS" });
  await menu.getByRole("menuitem", { name: "Layout: Canvas" }).click();
  await expect(page.getByTestId("canvas")).toHaveCount(0);
  await expect(page.locator(".shell .header")).toBeVisible();
});
