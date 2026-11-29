// Against the live demo (https://appos.assistant-ui.workers.dev) after a
// deploy: the cloud is wired in (dashboard → ShellEntry, sandbox →
// AppEntry), refuses what it must, and nothing else broke. Production sign-in
// waits for the origin client's key (docs/backend.md), so until then the
// dashboard shows no sign-in. Run by hand:
//   APPOS_LIVE=1 pnpm exec playwright test -c playwright.cloud.config.ts --project=live
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { labelForId } from "../../src/lib/swbn/identity";
import { innerBundle } from "../../src/lib/swbn/integrity";
import { sha512Hex } from "./apps";

const LIVE = "https://appos.assistant-ui.workers.dev";
const DRAW = "did:web:simonfarshid.com:apps:draw";
const signedIn = process.env.APPOS_LIVE_SIGNED_IN === "1";

test.skip(!process.env.APPOS_LIVE, "live checks run by hand (APPOS_LIVE=1)");

test("the dashboard loads with the cloud wired in", { tag: "@live" }, async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${LIVE}/accounts`);
  await page.getByRole("button", { name: "Add account" }).click();
  const cloudChoice = page.getByRole("region", { name: "Add account" }).getByRole("button", { name: /^appOS Cloud/ });
  const session = await request.get(`${LIVE}/api/auth/session`);
  if (session.status() === 503) {
    // Before the origin client's key is in place: the appOS Cloud can't be picked, 503s.
    await expect(cloudChoice).toBeDisabled();
    expect((await request.post(`${LIVE}/api/cloud/token`, { data: { app: DRAW }, headers: { origin: LIVE } })).status()).toBe(503);
  } else if (!signedIn) {
    // Signed out: "Sign in" shows, and the cloud refuses to mint tokens.
    expect(await session.json()).toEqual({ user: null });
    await expect(cloudChoice).toBeEnabled();
    expect((await request.post(`${LIVE}/api/cloud/token`, { data: { app: DRAW }, headers: { origin: LIVE } })).status()).toBe(401);
    // "Sign in" goes to accounts as the origin client, with PKCE.
    const login = await request.get(`${LIVE}/api/auth/login?return=/`, { maxRedirects: 0 });
    const to = new URL(login.headers().location);
    expect(to.origin + to.pathname).toBe("https://accounts.assistant-ui.com/api/auth/oauth2/authorize");
    expect(to.searchParams.get("client_id")).toBe(LIVE);
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
  }
  // Public bundle lookups reach the cloud through the dashboard's binding.
  const info = await request.get(`${LIVE}/api/cloud/bundles/${encodeURIComponent(DRAW)}/${"0".repeat(128)}/info`);
  expect(info.status()).toBe(404);
  expect((await info.json()).error).toBe("not-found");
  // The Docs app's feed: served uncached, to any dashboard.
  const feed = await request.get(`${LIVE}/apps/docs/updates.json`);
  expect(feed.headers()["cache-control"]).toBe("no-cache");
  expect(feed.headers()["access-control-allow-origin"]).toBe("*");
  expect((await feed.json()).versions.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("backends have no URL on app origins; the shell's handle path refuses what it must", { tag: "@live" }, async ({ request }) => {
  const origin = `https://${await labelForId(DRAW)}.apps.auiusercontent.com`;
  const old = await request.get(`${origin}/__appos/cloud/v1/health`);
  expect(old.status()).toBe(404);
  expect((await old.json()).error).toBe("no-fetch-path");
  const health = await request.get(`${LIVE}/api/cloud/app/v1/health`);
  expect(await health.json()).toEqual({ ok: true });
  expect((await request.get(`${LIVE}/api/cloud/app/v1/whoami`)).status()).toBe(401);
  const garbage = await request.get(`${LIVE}/api/cloud/app/v1/actors`, {
    headers: { authorization: "Bearer a.b.c" },
  });
  expect(garbage.status()).toBe(401);
  // From an app frame's origin: refused before the token is read.
  const fromApp = await request.get(`${LIVE}/api/cloud/app/v1/actors`, {
    headers: { authorization: "Bearer a.b.c", origin },
  });
  expect(fromApp.status()).toBe(403);
  // The cloud worker itself has no public URL.
  const direct = await request.get("https://appos-cloud.assistant-ui.workers.dev/").catch(() => undefined);
  expect(direct?.status() ?? 404).not.toBe(200);
});

test("a share link for Draw resolves its build (or says why it can't)", { tag: "@live" }, async ({ page }) => {
  const swbn = new Uint8Array(readFileSync(resolve(import.meta.dirname, "../../examples/draw.swbn")));
  const h = await sha512Hex(innerBundle(swbn));
  await page.goto(`${LIVE}/a/${encodeURIComponent(DRAW)}/b-live?h=${h}#k=${"A".repeat(32)}`);
  // It opens as a file (a tab), or, before anyone signed in has opened this
  // build, says the cloud has no copy (the DID document lists no feed).
  await expect
    .poll(async () => /\/apps\/[\w-]+$/.test(page.url()) || (await page.getByRole("alert").count()) > 0, { timeout: 20_000 })
    .toBe(true);
});
