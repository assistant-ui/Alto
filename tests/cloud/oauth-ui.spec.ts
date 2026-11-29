// appOS's consent page for agents (src/pages/Authorize.tsx, docs/oauth.md) in a browser, against the local cloud:
// what it asks, Allow sending the person back with a code and the issuer, Deny with access_denied, appOS's own git
// client, a refusal with its Back button, and a localhost client's warning. Runs on a phone too (playwright.cloud.config.ts, "phone").
//
// APPOS_SHOTS=<dir> also saves the page there, light and dark.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { signInToCloud } from "../e2e/helpers";
import { DASHBOARD } from "./apps";
import { REDIRECT, authorizeQuery, clientDoc, ownedFile, pkce, post } from "./agent";

const shots = process.env.APPOS_SHOTS;

/** The client's own page at its redirect URI: a stub that shows what came back. */
async function stubRedirect(page: Page) {
  await page.route(`${new URL(REDIRECT).origin}/**`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>Agent</title><p>Back in the agent.</p>" }));
}

async function setUp(page: Page) {
  const file = await ownedFile();
  await file.shell.fetch("/api/cloud/me");
  // Bob, an editor, signs in on this page.
  const bob = `bob-${Math.random().toString(36).slice(2, 8)}`;
  await file.owner.json(`${file.liveWorker}/_members`, post({ user: bob, role: "editor" }));
  await signInToCloud(page, bob);
  await stubRedirect(page);
  return { ...file, bob };
}

test("Allow: the page says who wants what in which file, then sends the person back with a code and iss", { tag: ["@e2e", "@phone"] }, async ({ page }, info) => {
  test.setTimeout(90_000);
  const { address, name } = await setUp(page);
  const client_id = await clientDoc({}, "Claude Code");
  const { challenge } = await pkce();
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id, resource: `${address}/mcp`, code_challenge: challenge, state: "s-42" })}`);
  const card = page.locator(".consent-card");
  await expect(card.getByRole("heading", { name: "Allow Claude Code?" })).toBeVisible();
  await expect(card).toContainText(`Claude Code wants to act as you in ${name}: use its tools and receive its events.`);
  // The whole metadata document's URL: a shared host (a gist, *.workers.dev) says nothing about who published it.
  await expect(card).toContainText(client_id);
  await expect(card).toContainText("127.0.0.1:43210");
  await expect(card.getByRole("note")).toContainText("runs on your computer");
  if (shots) {
    mkdirSync(shots, { recursive: true });
    const tag = info.project.name === "phone" ? "phone" : "desktop";
    await page.screenshot({ path: join(shots, `consent-${tag}-light.png`), fullPage: true });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.screenshot({ path: join(shots, `consent-${tag}-dark.png`), fullPage: true });
    await page.emulateMedia({ colorScheme: "light" });
  }
  await card.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL((u) => u.origin + u.pathname === REDIRECT);
  const back = new URL(page.url());
  expect(back.searchParams.get("code")).toMatch(/^ac\./);
  expect(back.searchParams.get("state")).toBe("s-42");
  expect(back.searchParams.get("iss")).toBe(DASHBOARD);
});

test("a workspace: the page asks for your workspace, not a file, and Allow sends the person back with a code", { tag: ["@e2e", "@phone"] }, async ({ page }) => {
  test.setTimeout(90_000);
  const handle = `ws-${Math.random().toString(36).slice(2, 8)}`;
  await signInToCloud(page, handle);
  // Their handle, claimed on first sign-in.
  await expect.poll(async () => (await page.request.get("/api/cloud/me")).json().then((m: { handle?: string }) => m.handle)).toBe(handle);
  await stubRedirect(page);
  const client_id = await clientDoc({}, "Claude Code");
  const { challenge } = await pkce();
  const resource = `${DASHBOARD}/${handle}/mcp`;
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id, resource, code_challenge: challenge, state: "s-ws" })}`);
  const card = page.locator(".consent-card");
  await expect(card.getByRole("heading", { name: "Allow Claude Code?" })).toBeVisible();
  await expect(card).toContainText("Claude Code wants to connect to your workspace: one address for the files you attach to it, with their tools.");
  await expect(card).toContainText("It reaches no file until you attach one to it");
  await expect(card).toContainText(resource);
  await card.getByRole("button", { name: "Allow" }).click();
  await page.waitForURL((u) => u.origin + u.pathname === REDIRECT);
  const back = new URL(page.url());
  expect(back.searchParams.get("code")).toMatch(/^ac\./);
  expect(back.searchParams.get("state")).toBe("s-ws");
});

test("Deny sends access_denied back; nothing is granted", { tag: ["@e2e", "@phone"] }, async ({ page }) => {
  test.setTimeout(90_000);
  const { address } = await setUp(page);
  const client_id = await clientDoc();
  const { challenge } = await pkce();
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id, resource: address, code_challenge: challenge, state: "s-7" })}`);
  await page.locator(".consent-card").getByRole("button", { name: "Deny" }).click();
  await page.waitForURL((u) => u.origin + u.pathname === REDIRECT);
  const back = new URL(page.url());
  expect(Object.fromEntries(back.searchParams)).toMatchObject({ error: "access_denied", state: "s-7", iss: DASHBOARD });
  expect(back.searchParams.has("code")).toBe(false);
});

test("appOS's own git client: the page says it's appOS's own, and Deny goes back to it", { tag: ["@e2e", "@phone"] }, async ({ page }) => {
  test.setTimeout(90_000);
  const { address, name } = await setUp(page);
  const { challenge } = await pkce();
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id: "appos-git", resource: address, code_challenge: challenge, state: "s-git" })}`);
  const card = page.locator(".consent-card");
  await expect(card.getByRole("heading", { name: "Allow git?" })).toBeVisible();
  await expect(card).toContainText(`git wants to act as you in ${name}: clone it and push to it with git.`);
  await expect(card).toContainText("appOS's own.");
  await expect(card).not.toContainText("Registered itself");
  await card.getByRole("button", { name: "Deny" }).click();
  await page.waitForURL((u) => u.origin + u.pathname === REDIRECT);
  expect(Object.fromEntries(new URL(page.url()).searchParams)).toMatchObject({ error: "access_denied", state: "s-git", iss: DASHBOARD });
});

test("a refusal shows why; Back returns the error to the client", { tag: ["@e2e", "@phone"] }, async ({ page }, info) => {
  test.setTimeout(90_000);
  const { address } = await setUp(page);
  const client_id = await clientDoc();
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id, resource: address })}`);
  const card = page.locator(".consent-card");
  await expect(card.getByRole("heading", { name: "Can't allow this" })).toBeVisible();
  await expect(card.getByRole("alert")).toContainText("PKCE");
  if (shots) await page.screenshot({ path: join(shots, `consent-${info.project.name === "phone" ? "phone" : "desktop"}-refused.png`), fullPage: true });
  await card.getByRole("button", { name: "Back to Test Agent" }).click();
  await page.waitForURL((u) => u.origin + u.pathname === REDIRECT);
  expect(new URL(page.url()).searchParams.get("error")).toBe("invalid_request");
});

test("an unknown client is refused on the page and never sent anywhere", { tag: ["@e2e", "@phone"] }, async ({ page }) => {
  test.setTimeout(90_000);
  const { address } = await setUp(page);
  await page.goto(`/oauth/authorize${authorizeQuery({ client_id: "https://nobody.example/missing.json", resource: address })}`);
  const card = page.locator(".consent-card");
  await expect(card.getByRole("heading", { name: "Can't allow this" })).toBeVisible();
  await expect(card.getByRole("alert")).toContainText("metadata document");
  await expect(card.getByRole("button", { name: /^Back/ })).toHaveCount(0);
});
