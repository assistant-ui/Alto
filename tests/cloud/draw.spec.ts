// End to end with the Draw example (examples/draw): two people, three
// browser contexts, the mock accounts issuer, the real workers under
// wrangler dev. Draw is signed here with a test key under its real DID,
// did:web:simonfarshid.com:apps:draw, whose document is mocked for the
// sandbox (browser route) and the cloud (the test fetch server).
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { packFiles } from "../../src/lib/pack";
import { signBundle, webCryptoSigner, type Signer } from "../../src/lib/swbn/integrity";
import { ACTIVE_FRAME, clickApp, cloudAccount, dropFile, openRecentFiles, sideBar, sideFrame, signInToCloud } from "../e2e/helpers";
import { uniq } from "./agent";
import { DASHBOARD, didDocument, sha512Hex } from "./apps";
import { mockRoute } from "./client";
import { innerBundle } from "../../src/lib/swbn/integrity";

const DID = "did:web:simonfarshid.com:apps:draw";
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhgGAWnkDKAAAAABJRU5ErkJggg==";
const ROOT = resolve(import.meta.dirname, "../..");

test.describe.configure({ mode: "serial" });

/** This worker's build of Draw: another worker (--repeat-each) builds it at the same time. */
let dist: string;
let signer: Signer;
let swbn: Uint8Array;
let hash: string;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

/**
 * One key for the whole run: each repeat (--repeat-each) is its own worker, and a new key there would be refused, as
 * the DID document the stack resolved first lists only the first ("does not list the key that signed this bundle").
 * From the runner's pid, which every worker of a run shares; each repeat still signs a bundle of its own.
 */
async function runSigner(): Promise<Signer> {
  const seed = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`draw-${process.ppid}`)));
  const pkcs8 = new Uint8Array([...Buffer.from("302e020100300506032b657004220420", "hex"), ...seed]);
  const key = await crypto.subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  const { x } = await crypto.subtle.exportKey("jwk", key);
  return webCryptoSigner(key, new Uint8Array(Buffer.from(x!, "base64url")));
}

test.beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), "appos-draw-"));
  execFileSync(process.execPath, [join(ROOT, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "--config", "examples/draw/vite.config.ts", "--logLevel", "warn"], {
    cwd: ROOT,
    env: { ...process.env, APPOS_DRAW_OUT: dist },
    stdio: "inherit",
  });
  signer = await runSigner();
  if (process.env.DEBUG_CLOUD) console.log("[debug] signer", (await import("../../src/lib/swbn/keys")).formatKey(signer.key));
  // A file unique to this run: the cloud stores bundles by the hash of the
  // inner .wbn, so the same build signed with another run's key would
  // resolve to that run's copy.
  const wbn = packFiles([
    ...walk(dist).map((f) => ({ path: `/${relative(dist, f)}`, body: readFileSync(f) })),
    { path: "/test-run.txt", body: crypto.randomUUID() },
  ]);
  swbn = await signBundle(wbn, DID, [signer]);
  hash = await sha512Hex(innerBundle(swbn));
  // The cloud resolves the DID through the test fetch server.
  await mockRoute("https://simonfarshid.com/apps/draw/did.json", didDocument(DID, [signer]), "application/did+json");
});

async function newContext(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  if (process.env.DEBUG_CLOUD) {
    ctx.on("console", (m) => console.log(`[console ${m.type()}]`, m.text().slice(0, 400)));
    ctx.on("weberror", (e) => console.log("[pageerror]", e.error().message));
    ctx.on("response", (r) => /__appos\/cloud|\/api\//.test(r.url()) && console.log("[resp]", r.status(), r.url().slice(0, 150)));
  }
  // The sandbox (and the dashboard's publisher check) resolve the DID through /__appos/did.
  await ctx.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === DID,
    (route) =>
      route.fulfill({
        json: didDocument(DID, [signer]),
        headers: { "cache-control": "no-store", "access-control-allow-origin": DASHBOARD },
      }),
  );
  return ctx;
}

/** Signs in on the mock accounts page as `who`. */
async function completeSignIn(page: Page, who: string) {
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
}

const signIn = signInToCloud;

/** The appOS Cloud account in Manage accounts, its avatar or initial. */
async function account(page: Page) {
  await page.goto("/accounts");
  await expect(cloudAccount(page).getByTestId("account-name")).toBeVisible();
  return cloudAccount(page).getByTestId("avatar");
}

const frame = (page: Page) => page.frameLocator(ACTIVE_FRAME);
const canvas = (page: Page) => frame(page).getByTestId("canvas");

async function stroke(page: Page, dx = 0) {
  // Draw ignores the pointer until the board's strokes arrive, and after a reload the canvas shows before they do.
  await expect(frame(page).getByTestId("status")).toHaveText("connected", { timeout: 20_000 });
  const c = canvas(page);
  await expect(c).toBeVisible();
  const box = (await c.boundingBox())!;
  const x = box.x + 60 + dx;
  const y = box.y + 60;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 12, y + i * 6);
  await page.mouse.up();
}

const strokes = (page: Page) => canvas(page).getAttribute("data-strokes").then(Number);

let alice: BrowserContext;
let bob: BrowserContext;
let a1: Page;
let link: string;

test("Alice signs in, installs Draw, draws; a second tab sees the same board", { tag: "@e2e" }, async ({ browser }) => {
  alice = await newContext(browser);
  // Alice's avatar loads from its own host (the page's CSP allows it).
  await alice.route("https://avatars.mock.test/**", (route) =>
    route.fulfill({ contentType: "image/png", body: Buffer.from(PNG_1PX, "base64") }),
  );
  a1 = await alice.newPage();
  const name = `alice-${uniq()}`;
  await signIn(a1, name);
  const avatar = (await account(a1)).locator("img");
  await expect(avatar).toHaveAttribute("src", `https://avatars.mock.test/${name}.png`);
  await expect.poll(() => avatar.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(1);
  if (process.env.SCREENSHOT_DIR) await a1.screenshot({ path: join(process.env.SCREENSHOT_DIR, "accounts-signed-in.png") });
  await a1.goto("/");
  await dropFile(a1, "draw.swbn", swbn);
  // A new board (the cloud keeps Alice's boards from other runs).
  await clickApp(a1, "Draw", { button: "right" });
  await a1.getByRole("menu", { name: "Draw" }).getByRole("menuitem", { name: "New" }).click();
  await expect(frame(a1).getByTestId("status")).toHaveText("connected", { timeout: 20_000 });
  await stroke(a1);
  await expect.poll(() => strokes(a1)).toBe(1);

  // The board works through the backend handle; a plain fetch from the
  // app's frame reaches no backend: not on its own origin, not on the shell's.
  const app = (await a1.locator(ACTIVE_FRAME).elementHandle())!;
  const inFrame = (await app.contentFrame())!;
  const plain = await inFrame.evaluate(async (dashboard) => {
    const own = await fetch("/__appos/cloud/v1/whoami");
    const shell = await fetch(`${dashboard}/api/cloud/app/v1/whoami`, { credentials: "include" }).then(
      (r) => r.status,
      () => "blocked",
    );
    return { own: own.status, error: ((await own.json()) as { error: string }).error, shell };
  }, DASHBOARD);
  expect(plain.own).toBe(404);
  expect(plain.error).toBe("no-fetch-path");
  expect(plain.shell === "blocked" || plain.shell === 403).toBe(true);

  const a2 = await alice.newPage();
  await a2.goto(a1.url());
  await expect.poll(() => strokes(a2), { timeout: 20_000 }).toBe(1);
  await stroke(a2, 100);
  await expect.poll(() => strokes(a1)).toBe(2);
  await a2.close();
});

test("Bob, signed out, opens a share link: it just runs; he signs in, joins and sees live strokes", { tag: "@e2e" }, async ({ browser }) => {
  await frame(a1).getByRole("button", { name: "Share" }).click();
  await expect(frame(a1).getByRole("status")).toHaveText("Share link copied");
  link = await a1.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`^${DASHBOARD}/a/did%3Aweb%3Asimonfarshid\\.com%3Aapps%3Adraw/cloud-Board-[A-Za-z0-9_-]+\\?h=${hash}#k=[A-Za-z0-9_-]+$`));

  bob = await newContext(browser);
  await bob.route("https://avatars.mock.test/**", (route) => route.abort());
  const b = await bob.newPage();
  await b.goto(link);
  // No install step and no sheet: the LiveWorker opens as a file, in a tab.
  await expect(b).toHaveURL(/\/apps\/[\w-]+$/, { timeout: 20_000 });
  await expect(b.locator(".app-tab.active")).toHaveAttribute("data-publisher", "by simonfarshid.com ✓");
  // Signed out: the app's own sheet asks to sign in.
  await frame(b).getByRole("button", { name: "Sign in to appOS Cloud" }).click();
  await completeSignIn(b, `bob-${uniq()}`);
  // Back on the link (its #k restored), onto the LiveWorker.
  await expect.poll(() => strokes(b), { timeout: 30_000 }).toBe(2);
  // On Home: a file in the appOS cloud.
  await openRecentFiles(b);
  await expect(b.locator('.home .file-row').first()).toContainText("appOS cloud");
  for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 760 }]) {
    await b.setViewportSize(viewport);
    if (process.env.SCREENSHOT_DIR) await b.screenshot({ path: join(process.env.SCREENSHOT_DIR, `home-shared-${viewport.width}.png`) });
  }
  await b.setViewportSize({ width: 1280, height: 720 });
  // Bob's avatar fails to load: his initial instead of a broken image.
  const avatar = await account(b);
  await expect(avatar).toHaveText("B");
  await expect(avatar.locator("img")).toHaveCount(0);
  if (process.env.SCREENSHOT_DIR) await b.screenshot({ path: join(process.env.SCREENSHOT_DIR, "accounts-avatar-fallback.png") });
  // Back past Home to the board.
  await b.goBack();
  await b.goBack();

  // Live both ways.
  await stroke(b, 200);
  await expect.poll(() => strokes(a1)).toBe(3);
  await stroke(a1, 300);
  await expect.poll(() => strokes(b)).toBe(4);

  // It opens from Home too, newest first: the same board.
  await openRecentFiles(b);
  await b.locator(".home .file-row-open").first().click();
  await expect.poll(() => strokes(b), { timeout: 20_000 }).toBe(4);
});

test("Bob's new board is a new file, his alone, in a cloud LiveWorker", { tag: "@e2e" }, async () => {
  const b = bob.pages()[0];
  const before = new URL(b.url()).pathname;
  await frame(b).getByRole("button", { name: "Boards" }).click();
  await frame(b).getByRole("button", { name: "New board" }).click();
  // The shell's New dialog: where it goes and its name (appos.newLiveFile()).
  await b.getByRole("dialog", { name: "New Draw file" }).getByRole("button", { name: "Create" }).click();
  // Its own tab, beside the first board on a wide screen; Open here moves it
  // to the main window.
  await expect(sideBar(b)).toContainText("Draw 2");
  await sideBar(b).getByRole("button", { name: "Open here" }).click();
  await expect(b).not.toHaveURL(new RegExp(`${before}$`));
  await expect(b.locator(".app-tab.active")).toContainText("Draw 2");
  await expect(sideBar(b)).toHaveCount(0);
  await expect(frame(b).getByTestId("status")).toHaveText("connected", { timeout: 20_000 });
  await expect.poll(() => strokes(b)).toBe(0);
  await stroke(b);
  await expect.poll(() => strokes(b)).toBe(1);
  // App info lists Draw's two files.
  await clickApp(b, "Draw", { button: "right" });
  await b.getByRole("menuitem", { name: "App info" }).click();
  const files = b.getByRole("dialog", { name: "Draw" }).getByRole("list", { name: "Draw files" });
  // At least these two (the cloud keeps Bob's boards from other runs): Alice's, shared with him, and his own,
  // each named as its owner's files name it ("Draw", then "Draw (2)", …).
  await expect(files).toContainText("shared with you");
  expect(await files.getByRole("listitem").count()).toBeGreaterThanOrEqual(2);
  await expect(files.getByRole("listitem").filter({ hasNotText: "shared with you" }).first()).toContainText(/Draw( \(\d+\))?/);
  if (process.env.SCREENSHOT_DIR) await b.screenshot({ path: join(process.env.SCREENSHOT_DIR, "launcher-draw.png") });
  await b.keyboard.press("Escape");
});

test("Boards: Bob's boards and the ones he opened lately, from appOS (appos.files.list(), recent()); one opens in its tab", { tag: "@e2e" }, async () => {
  const b = bob.pages()[0];
  // Draw again, on the board he used last.
  await clickApp(b, "Draw");
  await expect(frame(b).getByTestId("status")).toHaveText("connected", { timeout: 20_000 });
  await frame(b).getByRole("button", { name: "Boards" }).click();
  await expect(canvas(b)).toBeHidden();
  const yours = frame(b).getByRole("list", { name: "Your boards" });
  const recent = frame(b).getByRole("list", { name: "Recent" });
  // His own and Alice's, shared with him (the cloud keeps his boards from other runs too): names, where, when; no ids.
  await expect(yours.getByRole("button").filter({ hasText: "Shared" }).first()).toContainText("appOS cloud · Changed");
  await expect(yours.getByRole("button").filter({ hasNotText: "Shared" }).first()).toContainText("appOS cloud · Changed");
  await expect(yours).not.toContainText("cloud-Board-");
  // Both opened on this device, the newest first: his new board, then Alice's.
  await expect(recent.getByRole("button")).toHaveCount(2);
  await expect(recent.getByRole("button").first()).not.toContainText("Shared");
  await expect(recent.getByRole("button").first()).toContainText("Opened");
  await expect(recent.getByRole("button").nth(1)).toContainText("Shared");
  if (process.env.SCREENSHOT_DIR) {
    for (const [scheme, viewport] of [
      ["light", { width: 1280, height: 800 }],
      ["dark", { width: 1280, height: 800 }],
      ["light", { width: 390, height: 844 }],
      ["dark", { width: 390, height: 844 }],
    ] as const) {
      await b.emulateMedia({ colorScheme: scheme });
      await b.setViewportSize(viewport);
      await b.waitForTimeout(400);
      await b.screenshot({ path: join(process.env.SCREENSHOT_DIR, `draw-boards-${viewport.width < 600 ? "phone" : "desktop"}-${scheme}.png`) });
    }
    await b.emulateMedia({ colorScheme: "light" });
    await b.setViewportSize({ width: 1280, height: 720 });
  }
  // Alice's opens in its own tab, beside this one.
  await recent.getByRole("button").filter({ hasText: "Shared" }).click();
  await expect(sideBar(b)).toBeVisible();
  await expect.poll(() => sideFrame(b).getByTestId("canvas").getAttribute("data-strokes").then(Number), { timeout: 20_000 }).toBe(4);
  // The list closed: back to the board.
  await expect(canvas(b)).toBeVisible();
});

test("a wrong #k is refused", { tag: "@e2e" }, async ({ browser }) => {
  const carol = await newContext(browser);
  const c = await carol.newPage();
  await signIn(c, `carol-${uniq()}`);
  await c.goto(link.replace(/#k=.*/, "#k=" + "A".repeat(32)));
  await expect(frame(c).getByRole("alert")).toHaveText(/no longer works/, { timeout: 20_000 });
  await carol.close();
});

test("a link's build hash is a hint: unknown opens the newest build; malformed is refused", { tag: "@e2e" }, async ({ browser }) => {
  const eve = await newContext(browser);
  const e = await eve.newPage();
  await e.goto(link.replace(/\?h=[0-9a-f]+/, "?h=" + "0".repeat(128)));
  await expect(e).toHaveURL(/\/apps\/[\w-]+$/, { timeout: 20_000 });
  await e.goto(link.replace(/\?h=[0-9a-f]+/, "?h=nothex"));
  await expect(e.getByRole("alert")).toContainText("malformed");
  await eve.close();
});

test.afterAll(async () => {
  await alice?.close();
  await bob?.close();
  if (dist) rmSync(dist, { recursive: true, force: true });
});
