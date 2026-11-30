// Markdown's Copy link end to end: the document moves to the cloud as an
// ownerless live file, a signed-out second browser opens the short link,
// and edits sync both ways. Screenshots go to SCREENSHOT_DIR.
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { appFrame, dropFile, homeIcon, openApps } from "../e2e/helpers";
import { DASHBOARD } from "./apps";

const repo = resolve(import.meta.dirname, "../..");
const shots = process.env.SCREENSHOT_DIR ?? "test-results/screens";
let dir: string;
let bundle: Buffer;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-markdown-live-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: another worker (--repeat-each) builds the app at the same time with its own DID.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repo, APPOS_MARKDOWN_DID: did, APPOS_MARKDOWN_VERSION: "0.0.1", APPOS_MARKDOWN_BUILD: "1", APPOS_MARKDOWN_OUT: built };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/markdown/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "markdown.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);
});

test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

async function withMarkdown(page: Page) {
  await page.goto("/");
  await dropFile(page, "markdown.swbn", bundle);
  await openApps(page);
  await expect(homeIcon(page, "Markdown")).toBeVisible();
}

test("Copy link shares the document live; a second browser opens it and edits sync", { tag: "@e2e" }, async ({ browser }) => {
  const ownerCtx = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
  const owner = await ownerCtx.newPage();
  await withMarkdown(owner);
  await homeIcon(owner, "Markdown").click();
  const a = appFrame(owner);
  const editorA = a.getByRole("textbox", { name: "Markdown" });
  await editorA.fill("# Proposal\n\nFirst draft.");
  await a.getByRole("button", { name: "Done" }).click();
  await a.getByRole("button", { name: "Copy link" }).click();
  await expect(a.locator(".status")).toContainText("Link copied");
  const link = await owner.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`^${DASHBOARD}/f/[A-Za-z0-9_-]{11}#k=[A-Za-z0-9_-]{22}$`));

  // Someone else, signed out, with their own copy of Markdown.
  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  await withMarkdown(guest);
  await guest.goto(link);
  const b = appFrame(guest);
  await expect(b.locator(".doc h1")).toHaveText("Proposal");
  await expect(b.locator(".doc")).toContainText("First draft.");

  // The guest edits; the owner sees it without reloading.
  await b.getByRole("button", { name: "Edit" }).click();
  await b.getByRole("textbox", { name: "Markdown" }).fill("# Proposal\n\nSecond draft, from the guest.");
  await b.getByRole("button", { name: "Done" }).click();
  await expect(a.locator(".doc")).toContainText("Second draft, from the guest.");

  // And back: the owner edits while the guest views.
  await a.getByRole("button", { name: "Edit" }).click();
  await editorA.fill("# Proposal v3\n\nThird draft.");
  await a.getByRole("button", { name: "Done" }).click();
  await expect(b.locator(".doc h1")).toHaveText("Proposal v3");
  await guest.screenshot({ path: `${shots}/markdown-link-guest.png` });

  // Copy link again gives the same file.
  await a.getByRole("button", { name: "Copy link" }).click();
  await expect(a.locator(".status")).toContainText("Link copied");
  expect(await owner.evaluate(() => navigator.clipboard.readText())).toBe(link);

  // Reopening the link on the guest's device reopens the same file, current.
  await guest.goto(link);
  await expect(appFrame(guest).locator(".doc h1")).toHaveText("Proposal v3");

  // A wrong key opens nothing.
  await guest.goto(link.replace(/#k=.*/, `#k=${"A".repeat(22)}`));
  await expect(guest.getByRole("alert")).toContainText("doesn't exist");
  await ownerCtx.close();
  await guestCtx.close();
});
