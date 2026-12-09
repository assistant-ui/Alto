// appos.openExternal on iPhone Safari (WebKit): a popup an app's sandboxed frame opens inherits the sandbox,
// and WebKit won't show a page that sends Cross-Origin-Opener-Policy there (Safari: "Navigation was blocked by
// Cross-Origin-Opener-Policy"), which is what sign-in pages send. Asked through the shell, the page opens as a
// fresh top-level page and loads. (Routed responses skip COOP enforcement, so the blocked case isn't asserted here.)
import { expect, test } from "@playwright/test";
import { packFiles } from "../../src/lib/pack";
import { appFrame, dropFile, openApp } from "./helpers";

const SIGN_IN = "https://sign-in.example/authorize";

function linkApp(): Uint8Array {
  const enc = new TextEncoder();
  const html = `<!doctype html><title>Links</title>
<button id="shell" onclick="parent.postMessage({ type: 'appos:open-external', id: 'x1', url: '${SIGN_IN}' }, '*')">Through the shell</button>
<button id="bad" onclick="parent.postMessage({ type: 'appos:open-external', id: 'x2', url: 'javascript:alert(1)' }, '*')">Bad</button>
<p id="reply"></p>
<script>addEventListener("message", (e) => { if (e.data?.type === "appos:open-external:reply") document.getElementById("reply").textContent += (e.data.error ?? "ok") + " "; });</script>`;
  return packFiles([
    { path: "/index.html", body: enc.encode(html) },
    { path: "/manifest.webmanifest", body: enc.encode(JSON.stringify({ name: "Links", version: "1.0.0", start_url: "/" })) },
  ]);
}

test("an app opens a sign-in page with Cross-Origin-Opener-Policy through the shell", async ({ page, context }) => {
  await context.route(SIGN_IN, (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { "cross-origin-opener-policy": "same-origin" },
      body: "<!doctype html><title>Sign in</title><h1 id=ok>Sign in</h1>",
    }),
  );
  await page.goto("/");
  await dropFile(page, "links.wbn", linkApp());
  await openApp(page, "Links");
  const frame = appFrame(page);

  // Through the shell: a fresh top-level page that loads, with no opener.
  const [popup] = await Promise.all([context.waitForEvent("page"), frame.locator("#shell").click()]);
  await expect(popup.locator("#ok")).toHaveText("Sign in");
  expect(await popup.evaluate(() => window.opener)).toBeNull();
  await expect(frame.locator("#reply")).toHaveText("ok ");
  await popup.close();

  // Anything but https (or http on localhost, 127.0.0.1 or [::1]) is refused.
  await frame.locator("#bad").click();
  await expect(frame.locator("#reply")).toHaveText("ok bad-request ");
});
