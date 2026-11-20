// appos-host: a website embeds a signed app with <AppOSApp>, and answers its
// AI calls with its own service. The app is unchanged: it calls appos:ai as
// it does inside appOS. The host page (tests/e2e/embed/) runs on the dev
// dashboard's origin, an allowed sandbox parent.
import { expect, test, type Page } from "@playwright/test";
import { labelForId, labelForUrl } from "../../src/lib/swbn/identity";
import { aiProbeWbn, signedAiProbe } from "./ai-probe";
import { SANDBOX_PORT } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;

async function embed(page: Page, query: Record<string, string> = {}) {
  const { did, bytes } = await signedAiProbe();
  await page.route("**/__test/probe.swbn", (route) =>
    route.fulfill({ body: Buffer.from(bytes), contentType: "application/octet-stream" }),
  );
  const params = new URLSearchParams({ src: "/__test/probe.swbn", sandbox: SANDBOX, ...query });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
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
