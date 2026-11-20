import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { activeTab, appFrame, dropFile, homeIcon, openApps } from "./helpers";

// The Lightbox app (apps/lightbox): a scene source's screens as live frames,
// and a pin that goes to the source with what the page's reporter said was
// under it. The source here is a stand-in on another origin: lightbox.json,
// one scene page with a reporter, and feedback and pins endpoints.
// LIGHTBOX_SHOTS=<dir> saves the canvas and the pins there.
const repo = resolve(import.meta.dirname, "../..");
let dir: string;
let bundle: Buffer;
let server: Server;
let source: string;
const posted: { pin: Record<string, unknown>; crop?: string }[] = [];

const REGISTRY = {
  name: "Fixture",
  feedback: "feedback",
  pins: "pins",
  scenes: [
    { id: "home.hero", surface: "Home", title: "Hero", page: "scene.html?v=hero" },
    { id: "home.list", surface: "Home", title: "List", page: "scene.html?v=list", devices: ["desktop"] },
    { id: "settings.main", surface: "Settings", title: "Settings", page: "scene.html?v=settings" },
  ],
};

// A scene page and its reporter, as a source's page would have one.
const SCENE = `<!doctype html><meta charset="utf-8"><style>body{margin:0;font:16px system-ui;display:grid;place-items:center;height:100vh}
:root.dark{background:#111;color:#eee}button{font-size:32px;padding:40px 80px}</style>
<script>document.documentElement.classList.toggle("dark", /scheme=dark/.test(location.search))</script>
<button data-testid="cta">Get started</button>
<script>
addEventListener("message", (e) => {
  if (e.source !== parent || e.data?.type !== "lightbox:inspect") return;
  const el = document.elementFromPoint(e.data.x, e.data.y);
  const c = document.createElement("canvas"); c.width = 4; c.height = 4;
  parent.postMessage({ type: "lightbox:inspected", id: e.data.id, element: { element: el?.dataset.testid ? 'button[data-testid="' + el.dataset.testid + '"]' : String(el?.tagName).toLowerCase(), text: el?.textContent ?? "", path: "body" }, crop: c.toDataURL("image/png") }, "*");
});
parent.postMessage({ type: "lightbox:ready" }, "*");
</script>`;

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "appos-lightbox-"));
  const key = join(dir, "key.pem");
  const keygen = execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "keygen", key], { encoding: "utf8" });
  const did = /did:key:\S+/.exec(keygen)![0];
  const env = { ...process.env, INIT_CWD: repo, APPOS_LIGHTBOX_DID: did, APPOS_LIGHTBOX_VERSION: "0.0.1", APPOS_LIGHTBOX_BUILD: "1" };
  execFileSync(process.execPath, [join(repo, "node_modules/vite/bin/vite.js"), "build", "-c", "apps/lightbox/vite.config.ts", "--logLevel", "warn"], { cwd: repo, env });
  const out = join(dir, "lightbox.swbn");
  execFileSync(process.execPath, [join(repo, "scripts/appos.mjs"), "sign", "apps/lightbox", "--key", key, "--out", out, "--no-build"], { cwd: repo, env });
  bundle = readFileSync(out);

  server = createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type");
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "OPTIONS") return void res.writeHead(204).end();
    if (path === "/lightbox.json") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(REGISTRY));
    if (path === "/scene.html") return void res.writeHead(200, { "content-type": "text/html" }).end(SCENE);
    const pins = () => posted.map(({ pin }) => ({ ...pin, at: "2026-11-20T12:00:00Z", state: "open", label: "Waiting on nom", url: "https://example.com/thread/1" }));
    if (path === "/pins") return void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ pins: pins() }));
    if (path === "/feedback" && req.method === "POST") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        posted.push(JSON.parse(body));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ pin: pins().at(-1) }));
      });
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  source = `http://127.0.0.1:${(server.address() as { port: number }).port}/`;
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(dir, { recursive: true, force: true });
});

test("opens a source's scenes as live frames, and a pin goes to the source with the element and a crop, then shows in Pins", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto("/");
  await dropFile(page, "lightbox.swbn", bundle);
  await openApps(page);
  await homeIcon(page, "Lightbox").click();
  await expect(activeTab(page)).toContainText("Lightbox");
  const app = appFrame(page);

  // No source yet: the app asks for one.
  await app.getByLabel("Source URL").fill(`${source}lightbox.json`);
  await app.getByRole("button", { name: "Open" }).click();
  await expect(app.locator(".source-name")).toHaveText("Fixture");
  // A section per surface; each scene on its devices, in the light scheme.
  await expect(app.locator(".section-title")).toHaveText(["Home", "Settings"]);
  await expect(app.locator(".frame")).toHaveCount(5);
  const hero = app.locator('[data-frame="home.hero@desktop-light"]');
  await expect(app.frameLocator('[data-frame="home.hero@desktop-light"] iframe').getByTestId("cta")).toBeVisible();
  // Both schemes: twice the frames.
  await app.getByRole("button", { name: "Both" }).click();
  await expect(app.locator(".frame")).toHaveCount(10);
  await app.getByRole("button", { name: "Light" }).click();
  await expect(app.locator(".frame")).toHaveCount(5);
  await expect(app.frameLocator('[data-frame="home.hero@desktop-light"] iframe').getByTestId("cta")).toBeVisible();

  // Comment: click the middle of the frame, where the button is.
  await app.getByRole("button", { name: "Comment" }).click();
  await hero.locator(".hit").click();
  await app.getByLabel("Comment").fill("Make this button smaller");
  await app.getByRole("button", { name: "Send" }).click();
  await expect(app.getByRole("status")).toHaveText("Sent to Fixture, with a crop.");
  expect(posted).toHaveLength(1);
  const { pin, crop } = posted[0]!;
  expect(pin).toMatchObject({ scene: "home.hero", device: "desktop", scheme: "light", comment: "Make this button smaller", element: { element: 'button[data-testid="cta"]', text: "Get started" } });
  expect(Math.abs((pin.x as number) - 720)).toBeLessThan(30);
  expect(Math.abs((pin.y as number) - 450)).toBeLessThan(30);
  expect(pin.id).toMatch(/^lbx_[0-9a-f]{24}$/);
  expect(crop).toMatch(/^data:image\/png;base64,/);
  await expect(hero.locator(".pin")).toHaveCount(1);
  await expect(hero.locator(".frame-label")).toContainText("1 pin");

  // Pins: by scene, with the thread's state.
  await app.getByRole("button", { name: /^Pins/ }).click();
  const scene = app.getByRole("complementary", { name: "Pins" }).getByRole("region", { name: "Hero" });
  await expect(scene.getByRole("listitem")).toHaveCount(1);
  await expect(scene.getByRole("listitem")).toContainText("Make this button smaller");
  await expect(scene.getByRole("listitem")).toContainText("Waiting on nom");
  await expect(scene.getByRole("link", { name: "Thread" })).toHaveAttribute("href", "https://example.com/thread/1");
  if (process.env.LIGHTBOX_SHOTS) {
    mkdirSync(process.env.LIGHTBOX_SHOTS, { recursive: true });
    await page.screenshot({ path: join(process.env.LIGHTBOX_SHOTS, "appos-lightbox-pins.png") });
  }
});
