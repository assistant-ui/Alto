import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { activeTab, appFrame, dropFile, goHome, homeIcon, clickApp, openApps, openRecentFiles, sideFrame } from "./helpers";

// The Markdown app (apps/markdown) and file links: /a/<DID>/<name>#d=<data>
// opens a local file filled from the link, and reopens the same one.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let did: string;
let bundle: Buffer;
let fonts: string[];

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "appos-markdown-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  did = /did:key:\S+/.exec(keygen)![0];
  // Its own build folder: another worker (--repeat-each) builds the app at the same time with its own DID.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repo, APPOS_MARKDOWN_DID: did, APPOS_MARKDOWN_VERSION: "0.0.1", APPOS_MARKDOWN_BUILD: "1", APPOS_MARKDOWN_OUT: built };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/markdown/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "markdown.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", built, "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);
  fonts = readdirSync(join(built, "assets")).filter((f) => f.endsWith(".woff2"));
});

test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const DOC = `# Plan for *Monday*

Intro with \`code\` and <b>raw html</b>.

| Step | Owner |
| ---- | ----- |
| Ship | nom   |

\`\`\`ts
const x = 1;
\`\`\`
`;

function linkFor(text: string) {
  const data = deflateRawSync(Buffer.from(text)).toString("base64url");
  const name = createHash("sha256").update(text).digest("base64url").slice(0, 16);
  return `/a/${encodeURIComponent(did)}/${name}#d=${data}`;
}

test("a file link opens the document, titled by its H1, and reopens the same file", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "markdown.swbn", bundle);
  await openApps(page);
  await expect(homeIcon(page, "Markdown")).toBeVisible();

  await page.goto(linkFor(DOC));
  const frame = appFrame(page);
  await expect(frame.locator(".doc h1")).toHaveText("Plan for Monday");
  await expect(frame.locator(".doc table td").first()).toHaveText("Ship");
  await expect(frame.locator(".doc pre code")).toContainText("const x = 1;");
  // Raw HTML stays text.
  await expect(frame.locator(".doc b")).toHaveCount(0);
  await expect(frame.locator(".doc")).toContainText("<b>raw html</b>");
  await expect(activeTab(page)).toContainText("Plan for Monday");

  // Edit saves to the file, and the new H1 renames it.
  await frame.getByRole("button", { name: "Edit" }).click();
  const editor = frame.getByRole("textbox", { name: "Markdown" });
  await expect(editor).toHaveValue(DOC);
  await editor.fill("# Renamed\n\nHello.");
  await frame.getByRole("button", { name: "Done" }).click();
  await expect(frame.locator(".doc h1")).toHaveText("Renamed");
  await expect(activeTab(page)).toContainText("Renamed");

  // The link again: the same file, with the edit, not a second copy.
  await page.goto(linkFor(DOC));
  await expect(appFrame(page).locator(".doc h1")).toHaveText("Renamed");
  await openRecentFiles(page);
  await expect(page.locator(".home .file-row", { hasText: "Renamed" })).toHaveCount(1);
});

test("New makes an empty document that opens in Edit", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "markdown.swbn", bundle);
  await clickApp(page, "Markdown");
  const frame = appFrame(page);
  await expect(frame.getByRole("textbox", { name: "Markdown" })).toBeVisible();
  await frame.getByRole("textbox", { name: "Markdown" }).fill("# First\n");
  await frame.getByRole("button", { name: "New" }).click();
  await expect(page.locator(".app-tabs .app-tab")).toHaveCount(2);
  // On a wide screen it opens beside the first, in the side window.
  await expect(sideFrame(page).getByRole("textbox", { name: "Markdown" })).toHaveValue("");
  await expect(appFrame(page).getByRole("textbox", { name: "Markdown" })).toHaveValue("# First\n");
});

// appos-ui's fonts (packages/appos-ui/src/fonts.css): the app carries Geist's Latin files, and a script beyond them
// loads from the sandbox when the page shows it.
test("the app carries Geist's Latin only, and Cyrillic loads from the sandbox when a page shows it", async ({ page }) => {
  expect(fonts.map((f) => f.replace(/-[\w-]{8}\.woff2$/, "")).sort()).toEqual([
    "geist-latin-ext-wght-normal",
    "geist-latin-wght-normal",
    "geist-mono-latin-ext-wght-normal",
    "geist-mono-latin-wght-normal",
  ]);
  await page.goto("/");
  await dropFile(page, "markdown.swbn", bundle);
  await openApps(page);
  await expect(homeIcon(page, "Markdown")).toBeVisible();
  await page.goto(linkFor("# Привет, Grüße\n\nÇa va."));
  const frame = appFrame(page);
  await expect(frame.locator(".doc h1")).toHaveText("Привет, Grüße");
  const faces = await frame.locator("body").evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((f) => f.family === "Geist Variable" && f.status !== "unloaded")
      .map((f) => ({ range: f.unicodeRange, status: f.status }));
  });
  // Latin (the umlaut and the cedilla too) and Cyrillic, nothing else; each one loaded.
  expect(faces.map((f) => f.status)).toEqual(["loaded", "loaded"]);
  expect(faces.map((f) => f.range).join(" ")).toContain("U+400-45F");
  // Every file fonts.css names there is served, with its license.
  const css = readFileSync(join(repo, "packages/appos-ui/src/fonts.css"), "utf8");
  const paths = [...new Set([...css.matchAll(/url\("(\/__appos\/fonts\/[^"]+)"\)/g)].map((m) => m[1])), "/__appos/fonts/OFL.txt"];
  expect(paths).toHaveLength(8);
  const served = await frame.locator("body").evaluate(
    (_, list) => Promise.all(list.map(async (p) => { const r = await fetch(p); return `${p} ${r.status} ${r.headers.get("content-type")}`; })),
    paths,
  );
  expect(served).toEqual(paths.map((p) => `${p} 200 ${p.endsWith(".txt") ? "text/plain" : "font/woff2"}`));
});
