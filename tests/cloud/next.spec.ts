// A Next.js app's route handlers as its Web Actor in the cloud
// (docs/nextjs.md): examples/next-hello, built with the adapter and signed
// here, opened by a signed-in person. `fetch("/api/hello")` in the page goes
// through the sandbox's service worker and the backend handle to the cloud,
// whose copy of the server module calls appOS's AI gateway with the AI SDK's
// stock gateway provider (here answered by the mock's fake Anthropic).
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { clickApp, dropFile, openMenu } from "../e2e/helpers";
import { MOCK } from "./apps";

const ROOT = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "appos-next-cloud-"));
const swbn = join(dir, "next-hello.swbn");
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.beforeAll(() => {
  test.setTimeout(180_000);
  // A fresh key per run: a new app (did:key), so its cloud starts empty.
  const key = join(dir, "key.pem");
  writeFileSync(key, crypto.generateKeyPairSync("ed25519").privateKey.export({ format: "pem", type: "pkcs8" }));
  execFileSync(process.execPath, ["scripts/appos.mjs", "sign", "examples/next-hello", "--key", key, "--out", swbn], {
    cwd: ROOT,
    stdio: "pipe",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
});

test("a signed-in person's route handler runs in the cloud, its model call served by appOS's AI gateway", async ({ page }) => {
  await page.goto("/");
  await (await openMenu(page)).getByRole("menuitem", { name: "Sign in with assistant-ui" }).click();
  await page.getByLabel("Sign in as").fill("alice");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".home")).toBeVisible();

  await dropFile(page, "next-hello.swbn", readFileSync(swbn));
  await clickApp(page, "Next Hello");
  const frame = page.frameLocator(".app-pane.active iframe.app-frame");
  await expect(frame.getByRole("heading", { name: "Next Hello" })).toBeVisible();
  const cloud = page.waitForResponse((r) => r.url().includes("/api/cloud/app/v1/server/api/hello"));
  await frame.getByRole("button", { name: "Ask" }).click();
  expect((await cloud).status()).toBe(200);
  await expect(frame.getByTestId("answer")).toHaveText("fake reply to Say hello in five words.");
  const calls = (await (await fetch(`${MOCK}/__control/ai-calls`)).json()) as { model: string; text: string }[];
  expect(calls.at(-1)).toMatchObject({ model: "claude-haiku-5-5", text: "Say hello in five words." });
});
