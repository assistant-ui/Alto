import { expect, test, type Page } from "@playwright/test";
import { execFile, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { DASHBOARD, appFrame, activeTab, homeIcon, goHome, clickApp, openApps } from "./helpers";

const repo = resolve(import.meta.dirname, "../..");
// Made in beforeAll, not when the file loads: Playwright loads it in the runner too, where no afterAll runs.
let scratch: string;
test.beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "appos-e2e-"));
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const run = promisify(execFile);

interface FakeTool {
  name: string;
  execute: (input: Record<string, unknown>) => Promise<unknown>;
}

declare global {
  interface Window {
    __webmcp: Record<string, FakeTool>;
  }
}

/** Stands in for the browser's WebMCP, the way an agent would see it. */
async function fakeWebMcp(page: Page) {
  await page.addInitScript(() => {
    window.__webmcp = {};
    Object.defineProperty(document, "modelContext", {
      value: {
        registerTool(tool: FakeTool, opts?: { signal?: AbortSignal }) {
          window.__webmcp[tool.name] = tool;
          opts?.signal?.addEventListener("abort", () => {
            if (window.__webmcp[tool.name] === tool) delete window.__webmcp[tool.name];
          });
          return Promise.resolve();
        },
      },
    });
  });
}

/** Calls a tool through the page's WebMCP registration. */
function tool<T = any>(page: Page, name: string, input: Record<string, unknown> = {}) {
  return page.evaluate(
    async ([name, input]) => window.__webmcp[name as string].execute(input as Record<string, unknown>),
    [name, input] as const,
  ) as Promise<T>;
}

const page1 = (body: string) => `<!doctype html>
<html><head><title>Live</title><meta name="color-scheme" content="light dark"></head>
<body><h1 id="h">${body}</h1>
<script type="module">import { msg } from "/lib.js"; console.log("hello from", msg); </script>
</body></html>`;

test("dev app: create, write index.html, render, edit, live update, logs, promote", async ({ page }) => {
  await fakeWebMcp(page);
  await page.goto("/dev");
  await expect(page.locator("html")).toHaveAttribute("data-webmcp", "registerTool");

  // Create from the Dev viewer.
  await page.getByLabel("New dev app name").fill("Live Demo");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/dev\/dev-[\w-]+$/);
  const appId = page.url().split("/").pop()!;
  const preview = page.frameLocator(".dev-preview iframe");
  await expect(preview.getByText("Edit main.js and this page reloads.")).toBeVisible();

  // An agent writes index.html and an ES module over WebMCP.
  await tool(page, "write_file", { appId, path: "/lib.js", content: 'export const msg = "lib";' });
  await tool(page, "write_file", { appId, path: "/index.html", content: page1("Version one") });
  await expect(preview.locator("#h")).toHaveText("Version one");

  // Edits in the editor reload the running app.
  await page.getByRole("button", { name: "index.html" }).click();
  const editor = page.getByLabel("Edit /index.html");
  await expect(editor).toHaveValue(/Version one/);
  await editor.fill(page1("Version two"));
  await expect(preview.locator("#h")).toHaveText("Version two");

  // A tool write while the editor shows the file updates both.
  await tool(page, "write_file", { appId, path: "/index.html", content: page1("Version three") });
  await expect(preview.locator("#h")).toHaveText("Version three");
  await expect(editor).toHaveValue(/Version three/);

  // Console output reaches the log panel and get_app_logs.
  await expect(page.getByRole("list", { name: "Logs" })).toContainText("hello from lib");
  await tool(page, "write_file", {
    appId,
    path: "/lib.js",
    content: 'export const msg = "broken"; setTimeout(() => { throw new Error("kaboom") });',
  });
  await expect(page.getByRole("list", { name: "Logs" })).toContainText("kaboom");
  const logs = await tool<{ running: boolean; logs: { level: string; text: string }[] }>(
    page,
    "get_app_logs",
    { appId },
  );
  expect(logs.running).toBe(true);
  expect(logs.logs.some((l) => l.level === "log" && l.text === "hello from broken")).toBe(true);
  expect(logs.logs.some((l) => l.level === "error" && l.text.includes("kaboom"))).toBe(true);

  const files = await tool<{ files: { path: string }[] }>(page, "list_files", { appId });
  expect(files.files.map((f) => f.path)).toEqual(["/index.html", "/lib.js", "/main.js", "/style.css"]);

  // Promote: it becomes a normal app on the home screen.
  const promoted = await tool<{ installedAppId: string; updated: boolean }>(page, "promote_dev_app", { appId });
  expect(promoted.updated).toBe(false);
  await tool(page, "open_app", { appId: promoted.installedAppId });
  await expect(page).toHaveURL(new RegExp(`/apps/${promoted.installedAppId}$`));
  await expect(appFrame(page).locator("#h")).toHaveText("Version three");
  await goHome(page);
  await openApps(page);
  await expect(homeIcon(page, "Live")).toBeVisible();

  const listed = await tool<{ installed: { id: string }[]; dev: { id: string }[] }>(page, "list_apps");
  expect(listed.dev.map((d) => d.id)).toContain(appId);
  expect(listed.installed.map((a) => a.id)).toContain(promoted.installedAppId);
});

test("dev app with React from esm.sh renders without a build step", async ({ page }) => {
  // esm.sh is outside the test network's control; skip quietly if offline.
  const online = await fetch("https://esm.sh/react@19.3.1", { method: "HEAD" }).then(
    (r) => r.ok,
    () => false,
  );
  test.skip(!online, "esm.sh unreachable");
  await fakeWebMcp(page);
  await page.goto("/dev");
  const app = await tool<{ id: string }>(page, "create_dev_app", { name: "Reacty", template: "react" });
  await tool(page, "open_app", { appId: app.id });
  const preview = page.frameLocator(".dev-preview iframe");
  await preview.getByRole("button", { name: "Clicked 0 times" }).click({ timeout: 20_000 });
  await expect(preview.getByRole("button", { name: "Clicked 1 times" })).toBeVisible();
});

test("appos push of the todo example installs it, pushing again updates it", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-relay", "connected");
  const token = readFileSync(resolve(repo, ".appos-token"), "utf8").trim();
  // Push keeps one signing key per folder; keep this run's keys out of ~/.config.
  const keys = mkdtempSync(join(scratch, "keys-"));
  const env = { ...process.env, APPOS_URL: DASHBOARD, APPOS_TOKEN: token, APPOS_KEYS_DIR: keys };

  const first = await run(process.execPath, ["scripts/appos.mjs", "push", "examples/todo"], { cwd: repo, env });
  expect(first.stdout).toMatch(/^Installed Todo → http:\/\/localhost:\d+\/apps\/[\w-]+/);
  await openApps(page);
  await expect(homeIcon(page, "Todo")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Installed Todo");

  // The app runs from the pushed bundle, signed as the folder key's did:key.
  expect(first.stderr).toMatch(/Signed as did:key:z6Mk/);
  await clickApp(page, "Todo");
  const frame = appFrame(page);
  await expect(frame.getByText("Drop a bundle into appOS")).toBeVisible();
  await expect(activeTab(page)).toHaveAttribute("data-publisher", "Made on this device");
  const origin = await activeTab(page).getAttribute("data-sandbox-origin");
  await frame.getByLabel("New todo").fill("Survives the update");
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.getByText("Survives the update")).toBeVisible();
  await goHome(page);

  // Same slot: the app is updated in place, not added twice.
  const second = await run(
    process.execPath,
    ["scripts/appos.mjs", "push", "examples/todo", "--no-build"],
    { cwd: repo, env },
  );
  expect(second.stdout).toMatch(/^Updated Todo/);
  expect(second.stderr.match(/did:key:\w+/)?.[0]).toBe(first.stderr.match(/did:key:\w+/)?.[0]);
  await openApps(page);
  await expect(homeIcon(page, "Todo")).toHaveCount(1);

  // Same key, same origin, same data.
  await clickApp(page, "Todo");
  await expect(frame.getByText("Survives the update")).toBeVisible();
  await expect(activeTab(page)).toHaveAttribute("data-sandbox-origin", origin!);
  await goHome(page);

  // A bad token is refused.
  const bad = await run(process.execPath, ["scripts/appos.mjs", "push", "examples/todo.wbn"], {
    cwd: repo,
    env: { ...env, APPOS_TOKEN: "wrong" },
  }).catch((e: { stderr: string }) => e);
  expect((bad as { stderr: string }).stderr).toMatch(/401/);
});

test("appos dev opens the app, and a push after an edit reloads it in every dashboard tab", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-relay", "connected");
  const token = readFileSync(resolve(repo, ".appos-token"), "utf8").trim();
  const keys = mkdtempSync(join(scratch, "keys-"));
  const app = mkdtempSync(join(scratch, "dev-"));
  const html = (text: string) => `<!doctype html><title>Watch me</title><h1>${text}</h1>`;
  writeFileSync(join(app, "index.html"), html("First build"));
  const child = spawn(process.execPath, ["scripts/appos.mjs", "dev", app], {
    cwd: repo,
    env: { ...process.env, APPOS_URL: DASHBOARD, APPOS_TOKEN: token, APPOS_KEYS_DIR: keys, APPOS_DEV_DEBOUNCE_MS: "100" },
  });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  try {
    // The first push installs the dev slot and opens it in this tab.
    await expect(appFrame(page).getByRole("heading", { name: "First build" })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => out).toContain("Watching");

    // A newer dashboard tab gets the next push; the app open in the first one reloads.
    const other = await context.newPage();
    await other.goto("/");
    await expect(other.locator("html")).toHaveAttribute("data-relay", "connected");
    writeFileSync(join(app, "index.html"), html("Second build"));
    await expect(other.getByRole("status")).toHaveText("Updated Watch me");
    await expect(appFrame(page).getByRole("heading", { name: "Second build" })).toBeVisible({ timeout: 20_000 });
    expect(out).toMatch(/Updated Watch me → http:\/\/localhost:\d+\/apps\/[\w-]+/);
    await other.close();
  } finally {
    child.kill();
  }
});

test("MCP endpoint runs tools in the open dashboard", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-relay", "connected");
  const token = readFileSync(resolve(repo, ".appos-token"), "utf8").trim();
  const call = async (name: string, args: object) => {
    const res = await request.post("/__appos/mcp", {
      headers: { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream" },
      data: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    });
    expect(res.status()).toBe(200);
    return (await res.json()).result;
  };
  const created = await call("create_dev_app", { name: "From MCP" });
  expect(created.isError).toBe(false);
  const id = created.structuredContent.id as string;
  await call("write_file", { appId: id, path: "/index.html", content: "<title>M</title><p id=p>via mcp</p>" });
  await call("open_app", { appId: id });
  await expect(page).toHaveURL(new RegExp(`/dev/${id}$`));
  await expect(page.frameLocator(".dev-preview iframe").locator("#p")).toHaveText("via mcp");

  // The token never reaches the sandboxed app's origin, nor is it served as a file.
  expect(await (await request.get("/.appos-token")).text()).not.toContain(token);
  expect((await request.get("/__appos/relay/token")).status()).toBe(403);
});
