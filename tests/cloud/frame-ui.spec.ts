// Frame (apps/frame) in the shell, against the local cloud, built as its publish builds it: two people on one cloud
// file. Simon makes a design and sends Ada an edit link; each draws a shape the other sees without a reload, and each
// sees the other's cursor over the canvas, labelled.
import { expect, test, type Browser, type FrameLocator, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { innerBundle } from "../../src/lib/swbn/integrity";
import { appFrame, clickApp, dropFile, newFromStart, signInToCloud } from "../e2e/helpers";
import { uniq } from "./agent";
import { DASHBOARD, sha512Hex } from "./apps";
import { Frame, Shell } from "./client";

const repoRoot = resolve(import.meta.dirname, "../..");
let dir: string;
let bundle: Buffer;
let did: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "frame-ui-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: other suites build apps at the same time.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_FRAME_DID: did, APPOS_FRAME_VERSION: "0.0.1", APPOS_FRAME_BUILD: "1", APPOS_FRAME_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/frame/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  const out = join(dir, "frame.swbn");
  execFileSync(process.execPath, [join(repoRoot, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repoRoot, env });
  bundle = readFileSync(out);
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** `who` signed in, in a browser of their own, with Frame installed. */
async function person(browser: Browser, who: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signInToCloud(page, who);
  await dropFile(page, "frame.swbn", bundle);
  await expect(page.getByText("Added Frame")).toBeVisible();
  return page;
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

const layers = (app: FrameLocator) => app.getByRole("tree", { name: "Layers" });

test("two people edit one Frame file: each sees the other's shapes and cursor", { tag: "@e2e" }, async ({ browser }) => {
  test.setTimeout(180_000);
  const simon = `simon-${uniq()}`;
  const ada = `ada-${uniq()}`;

  // Simon's new design is a cloud file: Frame declares a LiveWorker.
  const s = await person(browser, simon);
  await clickApp(s, "Frame");
  await newFromStart(s, "Frame");
  const sApp = appFrame(s);
  await expect(sApp.getByRole("navigation", { name: "Tools" })).toBeVisible({ timeout: 20_000 });

  // An edit link to it, as the Share sheet would make (the owner's standing editor link).
  const files = (await (await (await Shell.as(simon)).fetch("/api/cloud/actors")).json()) as { files: { id: string; app: { did: string } }[] };
  const file = files.files.find((f) => f.app.did === did)!;
  const hash = await sha512Hex(innerBundle(bundle));
  const owner = await Frame.open(await Shell.as(simon), { did, swbn: bundle, hash }, "0.0.1", 1);
  const invite = await owner.json(`/actor/${file.id}/_invite?role=editor`);
  expect(invite.status, JSON.stringify(invite.body)).toBe(200);
  const link = `${DASHBOARD}/a/${encodeURIComponent(did)}/${file.id}?h=${hash}#k=${invite.body.key as string}`;

  // Ada opens it: the same design, live.
  const a = await person(browser, ada);
  await a.goto(link);
  const aApp = appFrame(a);
  await expect(aApp.getByRole("navigation", { name: "Tools" })).toBeVisible({ timeout: 30_000 });

  await sApp.locator("main").first().click({ position: { x: 4, y: 4 } });
  await drawWith(s, "r", [100, 100], [220, 200]);
  await expect(layers(sApp).getByRole("treeitem")).toHaveText(["Rectangle 1"]);
  await expect(layers(aApp).getByRole("treeitem")).toHaveText(["Rectangle 1"], { timeout: 20_000 });

  await aApp.locator("main").first().click({ position: { x: 4, y: 4 } });
  await drawWith(a, "o", [300, 120], [380, 180]);
  await expect(layers(aApp).getByRole("treeitem")).toHaveCount(2);
  await expect(layers(sApp).getByRole("treeitem", { name: /^Ellipse/ })).toBeVisible({ timeout: 20_000 });

  // Cursors: each one's pointer shows on the other's canvas, with a name.
  const aCanvas = (await aApp.locator("main").first().boundingBox())!;
  await a.mouse.move(aCanvas.x + 150, aCanvas.y + 150, { steps: 4 });
  const adaOnSimon = sApp.locator(`[data-peer-cursor="${ada}"]`);
  await expect(adaOnSimon).toBeVisible({ timeout: 20_000 });
  await expect(adaOnSimon).not.toHaveText("");
  const sCanvas = (await sApp.locator("main").first().boundingBox())!;
  await s.mouse.move(sCanvas.x + 250, sCanvas.y + 250, { steps: 4 });
  await expect(aApp.locator(`[data-peer-cursor="${simon}"]`)).toBeVisible({ timeout: 20_000 });

  // Leaving the canvas takes the pointer away.
  await a.mouse.move(aCanvas.x - 40, aCanvas.y - 40);
  await expect(adaOnSimon).toHaveCount(0, { timeout: 20_000 });
  if (process.env.APPOS_SHOTS) await s.screenshot({ path: `${process.env.APPOS_SHOTS}/frame-shared.png` });
});
