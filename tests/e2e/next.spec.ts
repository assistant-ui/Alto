// A plain Next.js app (examples/next-hello), built with appOS's adapter and
// packed, runs as an appOS app: its prerendered page hydrates, a client
// component works, a public/ file is served, and its route handler runs in
// the app's origin, where `streamText({ model: "openai/gpt-5" })` goes to the
// shell's AI service (here the embedding page's fake one). An app whose
// catch-all route handler (app/[...path]/route.js) would answer every path
// still gets the bundle's files at their paths, as in `next start`: its
// public/ file and Next's client chunks load, and the route answers every
// other path. docs/nextjs.md.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";
import { SANDBOX_PORT } from "./helpers";

// Made in beforeAll, not when the file loads: Playwright loads it in the runner too, where no afterAll runs.
let dir: string;
let wbn: string;
let catchAll: string;
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

test.beforeAll(() => {
  test.setTimeout(300_000);
  dir = mkdtempSync(join(tmpdir(), "appos-next-"));
  wbn = join(dir, "next-hello.wbn");
  execFileSync(process.execPath, ["scripts/appos.mjs", "pack", "examples/next-hello", "--out", wbn], {
    stdio: "pipe",
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  const app = join(dir, "catchall");
  const files: Record<string, string> = {
    "package.json": JSON.stringify({ private: true, type: "module", dependencies: { next: "*" } }),
    // Turbopack refuses packages linked from outside its root.
    "next.config.mjs": `export default { turbopack: { root: "/" } };\n`,
    "app/layout.js": "export default function Layout({ children }) { return <html><body>{children}</body></html>; }\n",
    "app/page.js": `import { Counter } from "./counter";\nexport default function Page() { return <main><h1>Catch-all</h1><Counter /></main>; }\n`,
    "app/counter.js": `"use client";
import { useState } from "react";
export function Counter() {
  const [n, setN] = useState(0);
  return <button onClick={() => setN(n + 1)}>Clicked {n} times</button>;
}
`,
    "app/[...path]/route.js": `export function GET(request) { return new Response("from the catch-all route at " + new URL(request.url).pathname); }\n`,
    "public/hello.txt": "Hello from public/\n",
  };
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(app, file)), { recursive: true });
    writeFileSync(join(app, file), contents);
  }
  // A real node_modules of its own, linking only next, react and react-dom: nothing Next writes reaches the repo's install.
  mkdirSync(join(app, "node_modules/.bin"), { recursive: true });
  for (const name of ["next", "react", "react-dom"]) symlinkSync(realpathSync(join("examples/next-hello/node_modules", name)), join(app, "node_modules", name), "dir");
  symlinkSync("../next/dist/bin/next", join(app, "node_modules/.bin/next"));
  catchAll = join(dir, "catchall.wbn");
  execFileSync(process.execPath, ["scripts/appos.mjs", "pack", app, "--out", catchAll], {
    stdio: "pipe",
    env: { ...process.env, NODE_PATH: "", NEXT_TELEMETRY_DISABLED: "1" },
  });
});

test("a Next.js app runs in appOS, its route handler's model call served by the shell", async ({ page }) => {
  await page.route("**/__test/next-hello.wbn", (route) => route.fulfill({ body: readFileSync(wbn) }));
  const params = new URLSearchParams({ src: "/__test/next-hello.wbn", sandbox: `http://{key}.localhost:${SANDBOX_PORT}` });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  const frame = page.frameLocator("iframe");
  await expect(frame.getByRole("heading", { name: "Next Hello" })).toBeVisible();
  // public/ ships as is.
  const app = page.frames().find((f) => f !== page.mainFrame())!;
  expect(await app.evaluate(async () => (await fetch("/hello.txt")).text())).toBe("Hello from next-hello's public/ folder.\n");
  // Hydrated: the client component's state works.
  await frame.getByRole("button", { name: "Clicked 0 times" }).click();
  await expect(frame.getByRole("button", { name: "Clicked 1 times" })).toBeVisible();
  // POST /api/hello runs the route handler; its model string reaches the shell.
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(frame.getByTestId("answer")).toHaveText("fake reply to Say hello in five words.");
  expect(await page.evaluate(() => (window as unknown as { aiCalls: unknown[] }).aiCalls)).toEqual([
    { model: "openai/gpt-5", text: "Say hello in five words." },
  ]);
});

test("a catch-all route handler leaves the bundle's files to the bundle: public/ files and Next's chunks load, other paths reach the route", async ({ page }) => {
  await page.route("**/__test/catchall.wbn", (route) => route.fulfill({ body: readFileSync(catchAll) }));
  const params = new URLSearchParams({ src: "/__test/catchall.wbn", sandbox: `http://{key}.localhost:${SANDBOX_PORT}` });
  await page.goto(`/tests/e2e/embed/index.html?${params}`);
  const frame = page.frameLocator("iframe");
  await expect(frame.getByRole("heading", { name: "Catch-all" })).toBeVisible();
  const app = page.frames().find((f) => f !== page.mainFrame())!;
  const get = (path: string) => app.evaluate(async (p) => (await fetch(p)).text(), path);
  expect(await get("/hello.txt")).toBe("Hello from public/\n");
  // A client chunk, as the page loads it, is the bundle's file.
  const chunk = await app.evaluate(() => [...document.scripts].map((s) => new URL(s.src || location.href).pathname).find((p) => p.startsWith("/_next/static/chunks/")));
  expect(chunk).toBeTruthy();
  expect(await get(chunk!)).not.toContain("from the catch-all route");
  // Hydrated: the chunks ran, and the client component's state works.
  await frame.getByRole("button", { name: "Clicked 0 times" }).click();
  await expect(frame.getByRole("button", { name: "Clicked 1 times" })).toBeVisible();
  // A path with no file reaches the route handler.
  expect(await get("/no/such/file")).toBe("from the catch-all route at /no/such/file");
});
