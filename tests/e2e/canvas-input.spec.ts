import { expect, test, type Page } from "@playwright/test";
import { BundleBuilder } from "wbn";
import { dropFile, homeIcon, openLauncher, placeWindow, clickApp, openApps } from "./helpers";
import { mockBridge, useCanvasLayout } from "./desktop-mock";

// Input inside canvas windows at any zoom: pointer events land under the
// cursor, and the focused window gets the keyboard.

/** A tiny app that reports where a pointer landed and what was typed. */
function probeBundle(): Uint8Array {
  const html = `<!doctype html><title>Probe</title>
<style>html,body{margin:0;height:100%}#pad{position:fixed;inset:0}#field{position:relative;z-index:1}</style>
<body><div id="pad"></div><output id="at">none</output><input id="field" aria-label="Field"><output id="pinches">0</output><output id="pinch-at"></output><div style="height:4000px"></div><script src="/probe.js"></script></body>`;
  const js = `const at = document.getElementById("at");
document.getElementById("pad").addEventListener("pointerdown", (e) => {
  at.textContent = Math.round(e.clientX) + "," + Math.round(e.clientY);
});
const pinches = document.getElementById("pinches");
addEventListener("wheel", (e) => {
  if (!e.ctrlKey) return;
  pinches.textContent = String(Number(pinches.textContent) + 1);
  document.getElementById("pinch-at").textContent = Math.round(e.clientX) + "," + Math.round(e.clientY) + "," + e.deltaY;
}, { passive: false });`;
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html; charset=utf-8" }, html);
  b.addExchange("/probe.js", 200, { "content-type": "text/javascript" }, js);
  b.setPrimaryURL("/");
  return b.createBundle();
}

const world = (page: Page) => page.getByTestId("canvas-world");
const win = (page: Page, name: string) => page.locator(`.canvas-window[aria-label="${name}"]`);
const FRAME = '.canvas-window[aria-label="Probe"] iframe.app-frame';

async function zoom(page: Page) {
  const t = await world(page).evaluate((el) => (el as HTMLElement).style.transform);
  return Number(/scale\(([-\d.e]+)\)/.exec(t)![1]);
}

/** The canvas camera, from the world's transform. */
async function camera(page: Page) {
  const t = await world(page).evaluate((el) => (el as HTMLElement).style.transform);
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t)!;
  return { x: Number(m[1]), y: Number(m[2]), z: Number(m[3]) };
}

/** A trackpad pinch as Chrome sends it: wheel events with ctrlKey. */
async function pinchAt(page: Page, x: number, y: number, deltaY: number, steps = 4) {
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  for (let i = 0; i < steps; i++) await page.mouse.wheel(0, deltaY);
  await page.keyboard.up("Control");
}

async function settle(page: Page) {
  await expect(world(page)).not.toHaveClass(/flying/);
}

/** Puts the camera at zoom `z` with the Probe window centred, through the
 * canvas store (the dev server serves the app's own module instance). */
async function lookAt(page: Page, z: number) {
  const id = await win(page, "Probe").getAttribute("data-window-id");
  const vp = (await page.getByTestId("canvas").boundingBox())!;
  await page.evaluate(
    async ({ id, z, w, h }) => {
      const url = "/src/canvas/store.ts";
      const store = (await import(/* @vite-ignore */ url)) as typeof import("../../src/canvas/store");
      const r = store.getCanvas().windows[id!];
      store.setCamera({ x: w / 2 - (r.x + r.w / 2) * z, y: h / 2 - (r.y + r.h / 2) * z, z });
    },
    { id, z, w: vp.width, h: vp.height },
  );
  await expect.poll(() => zoom(page)).toBeCloseTo(z, 3);
  return vp;
}

async function openProbe(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockBridge(page);
  await page.goto("/");
  await dropFile(page, "probe.wbn", probeBundle());
  await openApps(page);
  await expect(homeIcon(page, "Probe")).toBeVisible();
  await useCanvasLayout(page);
  await settle(page);
  await openLauncher(page);
  await clickApp(page, "Probe");
  await placeWindow(page);
  await expect(page.locator(`${FRAME}.loaded`)).toBeVisible({ timeout: 15_000 });
  await settle(page);
}

for (const z of [0.5, 1.5]) {
  test(`canvas: a click inside an app lands under the cursor at ${z * 100}% zoom`, async ({ page }) => {
    await openProbe(page);
    const vp = await lookAt(page, z);
    await expect(win(page, "Probe")).toHaveClass(/interactive/);
    const box = (await page.locator(FRAME).boundingBox())!;
    const probe = page.frameLocator(FRAME);
    for (const [dx, dy] of [[0, 0], [-80, -50], [120, 90]]) {
      const x = vp.x + vp.width / 2 + dx;
      const y = vp.y + vp.height / 2 + dy;
      await page.mouse.click(x, y);
      const want = [Math.round((x - box.x) / z), Math.round((y - box.y) / z)];
      await expect
        .poll(async () => {
          const [ax, ay] = (await probe.locator("#at").textContent())!.split(",").map(Number);
          return Math.abs(ax - want[0]) <= 2 && Math.abs(ay - want[1]) <= 2 ? "ok" : `${ax},${ay} (want ${want})`;
        })
        .toBe("ok");
    }
  });
}

test("canvas: the focused window takes the keyboard at 30% zoom", async ({ page }) => {
  await openProbe(page);
  // A second window (the built-in Terminal) to move focus to and back.
  await openLauncher(page);
  await clickApp(page, "Terminal");
  // Below and right of the app's window, clear of its title bar.
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await placeWindow(page, { x: box.x + box.width / 2 + 400, y: box.y + box.height / 2 + 250 });
  await expect(win(page, "Terminal")).toBeVisible();
  await settle(page);
  await lookAt(page, 0.3);
  // Focus the Terminal, then the app's window again, by their title bars.
  await win(page, "Terminal").locator(".canvas-window-title").click();
  await expect(win(page, "Probe")).not.toHaveClass(/focused/);
  await win(page, "Probe").locator(".canvas-window-title").click();
  await expect(win(page, "Probe")).toHaveClass(/interactive/);
  const probe = page.frameLocator(FRAME);
  await probe.locator("#field").click();
  await page.keyboard.type("hi-0+f");
  await expect(probe.locator("#field")).toHaveValue("hi-0+f");
  // Typing in the app never drove the canvas shortcuts.
  expect(await zoom(page)).toBeCloseTo(0.3, 3);
  // On the canvas's background, the bare keys zoom again.
  await page.locator(".canvas-toolbar").click({ position: { x: 2, y: 2 } });
  await page.getByTestId("canvas").focus();
  await page.keyboard.press("=");
  await settle(page);
  expect(await zoom(page)).toBeGreaterThan(0.3);
});

test("canvas: pinch over a focused app zooms the canvas, anchored under the cursor", async ({ page }) => {
  await openProbe(page);
  const vp = await lookAt(page, 1);
  await expect(win(page, "Probe")).toHaveClass(/interactive/);
  const x = vp.x + vp.width / 2 + 140;
  const y = vp.y + vp.height / 2 + 60;
  const before = await camera(page);
  // The world point under the cursor.
  const wx = (x - vp.x - before.x) / before.z;
  const wy = (y - vp.y - before.y) / before.z;

  // Pinch out (zoom out), then in, each time over the app.
  for (const [deltaY, grows] of [[10, false], [-10, true]] as const) {
    const from = await camera(page);
    // Pinch until it lands (the frame learns it is a canvas window as it loads).
    await expect
      .poll(async () => {
        await pinchAt(page, x, y, deltaY, 2);
        return (await camera(page)).z !== from.z;
      })
      .toBe(true);
    const after = await camera(page);
    expect(after.z > from.z).toBe(grows);
    // Still the same world point under the cursor.
    expect(vp.x + after.x + wx * after.z).toBeCloseTo(x, 0);
    expect(vp.y + after.y + wy * after.z).toBeCloseTo(y, 0);
  }
  // The app never saw the pinch.
  await expect(page.frameLocator(FRAME).locator("#pinches")).toHaveText("0");
});

test("canvas: plain scrolling inside a focused app still scrolls the app", async ({ page }) => {
  await openProbe(page);
  const vp = await lookAt(page, 1);
  await expect(win(page, "Probe")).toHaveClass(/interactive/);
  const before = await camera(page);
  await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
  await page.mouse.wheel(0, 300);
  const frame = (await (await page.locator(FRAME).elementHandle())!.contentFrame())!;
  await expect.poll(() => frame.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect(await camera(page)).toEqual(before);
});

test("tabs: pinch inside an app goes to the app", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await dropFile(page, "probe.wbn", probeBundle());
  await clickApp(page, "Probe");
  const frame = ".app-pane.active iframe.app-frame.loaded";
  await expect(page.locator(frame)).toBeVisible({ timeout: 15_000 });
  const box = (await page.locator(frame).boundingBox())!;
  const probe = page.frameLocator(frame);
  // The shell has told the frame who owns pinch by now.
  await expect(probe.locator("#pinches")).toHaveText("0");
  await expect
    .poll(async () => {
      await pinchAt(page, box.x + box.width / 2, box.y + box.height / 2, -10, 1);
      return Number(await probe.locator("#pinches").textContent());
    })
    .toBeGreaterThan(0);
});

test("tabs: a pinch the browser hands the shell, on the frame element, goes to the app at the same point", async ({ page }) => {
  // Chrome 158 sends a touchpad pinch over a cross-site frame below the page's
  // top left to the page, aimed at the iframe element (src/lib/sandbox.ts).
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await dropFile(page, "probe.wbn", probeBundle());
  await clickApp(page, "Probe");
  const frame = ".app-pane.active iframe.app-frame.loaded";
  await expect(page.locator(frame)).toBeVisible({ timeout: 15_000 });
  const probe = page.frameLocator(frame);
  await expect(probe.locator("#pinches")).toHaveText("0");
  const box = (await page.locator(frame).boundingBox())!;
  const x = box.x + 300;
  const y = box.y + 200;
  const prevented = await page.locator(frame).evaluate((el, [x, y]) => {
    const e = new WheelEvent("wheel", { ctrlKey: true, deltaY: -10, clientX: x, clientY: y, bubbles: true, cancelable: true });
    el.dispatchEvent(e);
    return e.defaultPrevented;
  }, [x, y]);
  // Taken here, so the browser doesn't zoom the page.
  expect(prevented).toBe(true);
  await expect(probe.locator("#pinches")).toHaveText("1");
  await expect(probe.locator("#pinch-at")).toHaveText("300,200,-10");
  // A plain wheel on the frame element is not a pinch.
  await page.locator(frame).evaluate((el) => el.dispatchEvent(new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true })));
  await page.waitForTimeout(200);
  await expect(probe.locator("#pinches")).toHaveText("1");
});
