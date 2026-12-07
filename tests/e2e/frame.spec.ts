import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { appFrame, clickApp, closeActiveTab, dropFile, newFromStart } from "./helpers";

// Frame (apps/frame): draw on the canvas, select and edit in the panels, undo, export, and reopen the file with
// everything as it was. Signed as a did:key of its own, as the other app suites are, since the did:web's document
// is only on the hosted appOS.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-frame-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repo, APPOS_FRAME_DID: did, APPOS_FRAME_VERSION: "0.0.1", APPOS_FRAME_BUILD: "1", APPOS_FRAME_OUT: built };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/frame/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "frame.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);
});

test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function newDesign(page: Page) {
  await page.goto("/");
  await dropFile(page, "frame.swbn", bundle);
  await clickApp(page, "Frame");
  await newFromStart(page, "Frame");
  await expect(appFrame(page).getByRole("navigation", { name: "Tools" })).toBeVisible();
}

/** Drags on the canvas with a tool, from and to points relative to the canvas's top left. */
async function drawWith(page: Page, key: string, from: [number, number], to: [number, number]) {
  const canvas = (await appFrame(page).locator("main").first().boundingBox())!;
  await page.keyboard.press(key);
  await page.mouse.move(canvas.x + from[0], canvas.y + from[1]);
  await page.mouse.down();
  await page.mouse.move(canvas.x + to[0], canvas.y + to[1], { steps: 8 });
  await page.mouse.up();
}

async function clickCanvas(page: Page, at: [number, number]) {
  const canvas = (await appFrame(page).locator("main").first().boundingBox())!;
  await page.mouse.click(canvas.x + at[0], canvas.y + at[1]);
}

test("draw a frame and a rectangle in it, edit it, undo, and reopen the file as it was", async ({ page }) => {
  await newDesign(page);
  const frame = appFrame(page);
  const layers = frame.getByRole("tree", { name: "Layers" });
  await expect(frame.getByText("Press F to draw a frame")).toBeVisible();

  await frame.locator("main").first().click({ position: { x: 4, y: 4 } });
  await drawWith(page, "f", [60, 60], [460, 360]);
  await drawWith(page, "r", [100, 100], [220, 200]);
  // Drawn inside the frame, the rectangle is its child.
  await expect(layers.getByRole("treeitem")).toHaveText(["Frame 1", "Rectangle 1"]);
  await expect(layers.getByRole("treeitem", { name: "Rectangle 1" })).toHaveAttribute("aria-level", "2");
  await expect(frame.getByText("Press F to draw a frame")).toHaveCount(0);

  // The new rectangle is selected: its properties show, relative to the frame.
  const x = frame.getByRole("textbox", { name: "X position" });
  await expect(x).toHaveValue("40");
  await expect(frame.getByRole("textbox", { name: "Width" })).toHaveValue("120");
  await x.fill("75");
  await x.press("Enter");
  await expect(x).toHaveValue("75");

  // Undo puts it back, redo takes the edit again.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(x).toHaveValue("40");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(x).toHaveValue("75");

  // Click selects, shift-click adds, Escape clears.
  await clickCanvas(page, [300, 300]);
  await expect(layers.getByRole("treeitem", { selected: true })).toHaveText(["Frame 1"]);
  await page.keyboard.press("Escape");
  await expect(frame.getByText("Select a layer to edit it")).toBeVisible();

  // Duplicate, then group the two rectangles.
  await layers.getByRole("treeitem", { name: "Rectangle 1" }).click();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(layers.getByRole("treeitem")).toHaveCount(3);
  // The copy is on top and selected; shift-click adds the original below it.
  await layers.getByRole("treeitem", { name: "Rectangle 1" }).last().click({ modifiers: ["Shift"] });
  await page.keyboard.press("ControlOrMeta+g");
  await expect(layers.getByRole("treeitem", { name: "Group 1" })).toBeVisible();

  // The file keeps it all: reload opens the same file, layers and positions as they were.
  await page.waitForTimeout(700); // the autosave's 500 ms debounce
  await page.reload();
  const reopened = appFrame(page).getByRole("tree", { name: "Layers" });
  await expect(reopened.getByRole("treeitem")).toHaveText(["Frame 1", "Group 1", "Rectangle 1", "Rectangle 1"]);
  await reopened.getByRole("treeitem", { name: "Frame 1" }).click();
  await expect(appFrame(page).getByRole("textbox", { name: "Width" })).toHaveValue("400");
});

test("export the selection as SVG", async ({ page }) => {
  await newDesign(page);
  const frame = appFrame(page);
  await frame.locator("main").first().click({ position: { x: 4, y: 4 } });
  await drawWith(page, "o", [100, 100], [180, 160]);
  await frame.getByRole("combobox", { name: "Export format" }).selectOption("svg");
  const [download] = await Promise.all([page.waitForEvent("download"), frame.getByRole("button", { name: "Export", exact: true }).click()]);
  expect(download.suggestedFilename()).toBe("Ellipse 1.svg");
  const svg = readFileSync((await download.path())!, "utf8");
  expect(svg).toMatch(/^<svg [^>]*width="80" height="60"/);
  expect(svg).toContain("<ellipse");
});

test("each file is its own design", async ({ page }) => {
  await newDesign(page);
  const frame = appFrame(page);
  await frame.locator("main").first().click({ position: { x: 4, y: 4 } });
  await drawWith(page, "r", [100, 100], [180, 160]);
  await expect(frame.getByRole("tree", { name: "Layers" }).getByRole("treeitem")).toHaveText(["Rectangle 1"]);
  // Closing its tab, Frame opens on its start page again: New file there is a second design.
  await closeActiveTab(page);
  await clickApp(page, "Frame");
  await newFromStart(page, "Frame");
  await expect(appFrame(page).getByText("Press F to draw a frame")).toBeVisible();
  await expect(appFrame(page).getByText("No layers yet")).toBeVisible();
});
