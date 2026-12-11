// @assistant-ui/appos-host: a website embeds a signed app with <AppOSApp>, and answers its
// AI calls with its own service. The app is unchanged: it calls appos:ai as
// it does inside appOS. The host page (tests/e2e/embed/) runs on the dev
// dashboard's origin, an allowed sandbox parent.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { labelForId, labelForUrl } from "../../src/lib/swbn/identity";
import { aiProbeWbn, signedAiProbe } from "./ai-probe";
import { SANDBOX_PORT } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;

async function embed(page: Page, query: Record<string, string> = {}, host = "") {
  const { did, bytes } = await signedAiProbe();
  await page.route("**/__test/probe.swbn", (route) =>
    route.fulfill({ body: Buffer.from(bytes), contentType: "application/octet-stream" }),
  );
  const params = new URLSearchParams({ src: "/__test/probe.swbn", sandbox: SANDBOX, ...query });
  await page.goto(`${host}/tests/e2e/embed/index.html?${params}`);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Ask" }).click();
  return { did, frame, out: frame.locator("#out") };
}

test("runs the app on its own origin and serves its AI call from the host", async ({ page }) => {
  const { did, frame, out } = await embed(page);
  await expect(out).toHaveText("fake reply to ping");
  await expect(out).toHaveAttribute("data-state", "done");
  // The app's DID decides its origin, as in appOS.
  await expect(page.locator("iframe")).toHaveAttribute("src", new RegExp(`^http://${await labelForId(did)}\\.localhost:${SANDBOX_PORT}/`));
  expect(await page.evaluate(() => (window as unknown as { aiCalls: unknown[] }).aiCalls)).toEqual([{ model: "probe-model", text: "ping" }]);
  // A second call on the same frame works too.
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(out).toHaveText("fake reply to ping");
});

test("a denied default never reaches the service", async ({ page }) => {
  const { out } = await embed(page, { permission: "denied" });
  await expect(out).toHaveText(/^denied: /);
  expect(await page.evaluate(() => (window as unknown as { aiCalls: unknown[] }).aiCalls)).toEqual([]);
});

test("prompt asks over the frame, once", async ({ page }) => {
  const { frame, out } = await embed(page, { permission: "prompt" });
  const dialog = page.getByRole("dialog", { name: "Permission" });
  await expect(dialog).toContainText("AI Probe wants to use AI.");
  await dialog.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(out).toHaveText("fake reply to ping");
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(out).toHaveAttribute("data-state", "done");
  await expect(dialog).toBeHidden();
});

test("the service's rate limit reaches the app as rate-limited", async ({ page }) => {
  const { out } = await embed(page, { ai: "limited" });
  await expect(out).toHaveText("rate-limited: Too many requests. Try again in 30 s.");
});

test("a tampered bundle is refused before anything boots", async ({ page }) => {
  const { bytes } = await signedAiProbe();
  bytes[bytes.length - 20] ^= 1;
  await page.route("**/__test/bad.swbn", (route) => route.fulfill({ body: Buffer.from(bytes) }));
  const params = new URLSearchParams({ src: "/__test/bad.swbn", sandbox: SANDBOX });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  await expect(page.getByRole("alert")).toContainText("signature");
  await expect(page.locator("iframe")).not.toHaveAttribute("src", /.+/);
});

test("an unsigned .wbn from the site itself runs on its URL's origin", async ({ page, baseURL }) => {
  await page.route("**/__test/probe.wbn", (route) => route.fulfill({ body: Buffer.from(aiProbeWbn()) }));
  const params = new URLSearchParams({ src: "/__test/probe.wbn", sandbox: SANDBOX });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(frame.locator("#out")).toHaveText("fake reply to ping");
  const label = await labelForUrl(`${new URL(baseURL!).origin}/__test/probe.wbn`);
  await expect(page.locator("iframe")).toHaveAttribute("src", new RegExp(`^http://${label}\\.localhost:${SANDBOX_PORT}/`));
  // Opened again: the sandbox finds it by hash, and it still works.
  await page.reload();
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(frame.locator("#out")).toHaveText("fake reply to ping");
});

test("an unsigned .wbn from another site is refused", async ({ page, baseURL }) => {
  await page.route("http://127.0.0.1:*/__test/other.wbn", (route) =>
    route.fulfill({ body: Buffer.from(aiProbeWbn()), headers: { "access-control-allow-origin": "*" } }),
  );
  // Same server, another origin: 127.0.0.1 instead of localhost.
  const params = new URLSearchParams({ src: `http://127.0.0.1:${new URL(baseURL!).port}/__test/other.wbn`, sandbox: SANDBOX });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  await expect(page.getByRole("alert")).toContainText("must come from this site");
});

test("the sandbox itself refuses an unsigned bundle claimed for another origin", async ({ page }) => {
  await page.goto("/tests/e2e/embed/index.html?src=/__test/none.wbn&sandbox=" + encodeURIComponent(SANDBOX));
  const url = "https://example.com/app.wbn";
  const origin = SANDBOX.replace("{key}", await labelForUrl(url));
  const wbn = Array.from(aiProbeWbn());
  const answer = await page.evaluate(
    ({ origin, url, wbn }) =>
      new Promise<unknown>((resolve) => {
        const iframe = document.createElement("iframe");
        iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
        addEventListener("message", (e) => {
          if (e.origin !== origin) return;
          if (e.data?.type === "appos:ready") {
            const bundle = new Uint8Array(wbn).buffer;
            iframe.contentWindow!.postMessage({ type: "appos:load-url", bundle, url, hash: "x" }, origin, [bundle]);
          } else resolve(e.data);
        });
        iframe.src = `${origin}/__appos/boot.html`;
        document.body.append(iframe);
      }),
    { origin, url, wbn },
  );
  expect(answer).toMatchObject({ type: "appos:error", message: expect.stringContaining("own origin") });
});

/** Every request appos-client can send (its ask("appos:…") calls). */
const CLIENT_REQUESTS = [
  ...new Set(
    [...readFileSync(new URL("../../packages/appos-client/src/index.ts", import.meta.url), "utf8").matchAll(/\bask(?:<.*?>)?\(\s*"(appos:[\w-]+)"/g)].map((m) => m[1]!),
  ),
];

test("the host answers every request an app sends at once, and says unavailable to each it doesn't serve, a new one too", async ({ page }) => {
  // A sample, so a change to how appos-client asks can't empty the list.
  expect(CLIENT_REQUESTS).toEqual(expect.arrayContaining(["appos:hello", "appos:install", "appos:connections", "appos:files-do", "appos:share-sheet"]));
  const { out } = await embed(page);
  await expect(out).toHaveText("fake reply to ping");
  const app = page.frames().find((f) => f.parentFrame() === page.mainFrame())!;
  const requests = [...CLIENT_REQUESTS, "appos:not-yet-in-any-sdk"];
  const answers = await app.evaluate(
    (types) =>
      Promise.all(
        types.map(
          (type, i) =>
            new Promise<[string, string]>((resolve) => {
              const id = `probe-${i}`;
              const timer = setTimeout(() => {
                removeEventListener("message", onMessage);
                resolve([type, "no answer"]);
              }, 3000);
              const onMessage = (e: MessageEvent) => {
                const d = e.data as { type?: string; id?: string; error?: string } | null;
                if (e.source !== parent || d?.type !== `${type}:reply` || d.id !== id) return;
                clearTimeout(timer);
                removeEventListener("message", onMessage);
                resolve([type, d.error ?? "served"]);
              };
              addEventListener("message", onMessage);
              parent.postMessage({ type, id }, "*");
            }),
        ),
      ),
    requests,
  );
  // What the embed serves; everything else is unavailable.
  const served: Record<string, string> = { "appos:permission": "served", "appos:open-settings": "served", "appos:open-external": "bad-request" };
  expect(Object.fromEntries(answers)).toEqual(Object.fromEntries(requests.map((type) => [type, served[type] ?? "unavailable"])));
});

test("a pinch the browser hands the host page, on the frame element, goes to the app at the same point", async ({ page }) => {
  // Chrome 158 sends a touchpad pinch over a cross-site frame below the page's
  // top left to the page, aimed at the iframe element (src/lib/frame-pinch.ts).
  const { frame, out } = await embed(page, { inset: "120px 0 0 200px" });
  await expect(out).toHaveText("fake reply to ping");
  const iframe = page.locator("iframe");
  const box = (await iframe.boundingBox())!;
  const prevented = await iframe.evaluate(
    (el, [x, y]) => {
      const e = new WheelEvent("wheel", { ctrlKey: true, deltaY: -10, clientX: x, clientY: y, bubbles: true, cancelable: true });
      el.dispatchEvent(e);
      return e.defaultPrevented;
    },
    [box.x + 300, box.y + 200],
  );
  // Taken here, so the browser doesn't zoom the page.
  expect(prevented).toBe(true);
  await expect(frame.locator("#pinches")).toHaveText("1");
  await expect(frame.locator("#pinch-at")).toHaveText("300,200");
  // A plain wheel on the frame element is not a pinch.
  await iframe.evaluate((el) => el.dispatchEvent(new WheelEvent("wheel", { deltaY: 10, bubbles: true, cancelable: true })));
  await page.waitForTimeout(200);
  await expect(frame.locator("#pinches")).toHaveText("1");
});

test.describe("in real Chrome", () => {
  // Chrome 158 misroutes the pinch (the test above) and Playwright's bundled Chromium 156 doesn't, so only Google
  // Chrome shows the bug. On CI it is the runner's own Chrome, which the Test workflow mounts into its container, and a
  // run there without it fails; elsewhere, without Chrome, the test is skipped.
  // It is a second browser, started cold: on CI its launch and first page take 4 to 6 s and now and then 20 s or more,
  // which once ran the test past its 30 s (AUI-458). So it starts here, on a clock of its own; and since a call on a
  // browser the test didn't get from its fixtures isn't named when the test times out, its page fails a call that hangs
  // by name.
  // Its profile is a folder of the test's own, removed after Chrome closes: Playwright 1.64 leaves the one it makes in
  // TMPDIR when Chrome isn't installed.
  let profile: string;
  let chrome: BrowserContext | undefined;
  let page: Page;
  test.beforeAll(async ({ playwright }) => {
    test.setTimeout(120_000);
    profile = mkdtempSync(join(tmpdir(), "appos-chrome-"));
    const launched = await playwright.chromium.launchPersistentContext(profile, { channel: "chrome", timeout: 90_000 }).catch((error: Error) => error);
    if (launched instanceof Error) {
      const missing = /is not found at/.test(launched.message);
      test.skip(missing && !process.env.CI, "Google Chrome isn't installed here (pnpm exec playwright install chrome); the Test workflow runs this in Chrome.");
      throw launched;
    }
    chrome = launched;
    page = chrome.pages()[0] ?? (await chrome.newPage());
    page.setDefaultTimeout(15_000);
  });
  test.afterAll(async () => {
    await chrome?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  });

  test("Chrome's own trackpad pinch over the app zooms the app, not the host page", async ({ baseURL }) => {
    // The host page is on 127.0.0.1, its own site, so the app's frame is
    // cross-site; and the app sits below and right of the page's top left.
    // Both are needed to see it.
    await page.setViewportSize({ width: 1200, height: 800 });
    const host = new URL(baseURL!);
    host.hostname = "127.0.0.1";
    const { frame, out } = await embed(page, { inset: "120px 0 0 200px" }, host.origin);
    await expect(out).toHaveText("fake reply to ping");
    await expect(frame.locator("#pinches")).toHaveText("0");
    const box = (await page.locator("iframe").boundingBox())!;
    const at = { x: box.x + 300, y: box.y + 200 };

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.synthesizePinchGesture", { x: at.x, y: at.y, scaleFactor: 1.5, gestureSourceType: "mouse" });
    await cdp.detach();
    await expect.poll(async () => Number(await frame.locator("#pinches").textContent())).toBeGreaterThan(0);
    await expect(frame.locator("#pinch-at")).toHaveText("300,200");
    expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);

    // Two-finger scroll over the frame is not a pinch.
    const pinches = await frame.locator("#pinches").textContent();
    await page.mouse.move(at.x, at.y);
    await page.mouse.wheel(0, 40);
    await page.waitForTimeout(200);
    await expect(frame.locator("#pinches")).toHaveText(pinches!);
  });
});
