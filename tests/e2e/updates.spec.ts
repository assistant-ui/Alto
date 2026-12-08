import { expect, test, type Page } from "@playwright/test";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, normalize, resolve } from "node:path";
import { promisify } from "node:util";
import { appFrame, closeActiveTab, dropFile, goHome, homeIcon, openApp, originForLabel, clickApp, openApps } from "./helpers";

// OS updates end to end. Apps are published with the real CLI
// (`appos publish`) into a folder served by a local HTTP server. The sandbox's
// /__appos/fetch-update proxy only fetches public https URLs, which a test
// can't serve, so a Playwright route stands in for it: it maps
// https://updates-test.example.com/<path> to the local server. The real
// proxy's hardening is tested in tests/unit/updates.test.ts and, against the
// running sandbox, at the end of this file. DID documents are mocked as in
// signing.spec.ts. Everything else (the hidden boot page, the sandbox's
// verification, the dashboard's storage) is real.

const run = promisify(execFile);
const CLI = resolve(import.meta.dirname, "../../scripts/appos.mjs");
const HOST = "updates-test.example.com";
const NAME = "Updater";

let server: Server;
let serverUrl: string;
let root: string;
/** Paths the update server was asked for, in order. */
const served: string[] = [];

test.beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "appos-updates-"));
  server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname));
    served.push(path);
    try {
      const body = readFileSync(join(root, "site", path));
      res.writeHead(200, { "content-type": path.endsWith(".json") ? "application/json" : "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404);
      res.end("not found");
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(async () => {
  await new Promise((r) => server.close(r));
  rmSync(root, { recursive: true, force: true });
});

/** One publisher: a did:web app, its key and its update folder. */
class Publisher {
  readonly did: string;
  readonly updateUrl: string;
  readonly app: string;
  readonly out: string;
  multikeys: string[] = [];

  constructor(readonly slug: string) {
    this.did = `did:web:${HOST}:apps:${slug}`;
    this.updateUrl = `https://${HOST}/apps/${slug}/updates.json`;
    this.app = join(root, "src", slug);
    this.out = join(root, "site", "apps", slug);
    mkdirSync(this.app, { recursive: true });
  }

  cli(...args: string[]) {
    return run(process.execPath, [CLI, ...args], { cwd: root, env: { ...process.env, INIT_CWD: root } });
  }

  /** Makes a signing key; returns its file. */
  async keygen(name: string) {
    const file = join(root, `${this.slug}-${name}.key`);
    const { stdout } = await this.cli("keygen", file, "--did", this.did);
    this.multikeys.push(/Multikey:\s+(z\S+)/.exec(stdout)![1]);
    return file;
  }

  /** The DID document, listing `keys` (Multikeys). */
  document(keys = this.multikeys.slice(0, 1)) {
    return {
      "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
      id: this.did,
      assertionMethod: keys.map((k, i) => ({
        id: `${this.did}#k${i}`,
        type: "Multikey",
        controller: this.did,
        publicKeyMultibase: k,
      })),
    };
  }

  /** The beta channel's feed, which the app lists in appos.channels. */
  get betaUrl() {
    return `https://${HOST}/apps/${this.slug}/updates-beta.json`;
  }

  /**
   * Writes the app at `version` (and `build`, if given) and publishes it with
   * `key` to `channel`'s feed. Returns the .swbn bytes.
   */
  async publish(
    version: string,
    key: string,
    { force = false, build, channel }: { force?: boolean; build?: number; channel?: string } = {},
  ) {
    writeFileSync(
      join(this.app, "index.html"),
      `<!doctype html><link rel="manifest" href="manifest.webmanifest"><title>${NAME}</title>
<p id="v">Version ${version}</p>
<input aria-label="Note" id="text"><button id="save">Save</button>
<p id="note"></p>
<button id="check">Check for update</button><p id="checked"></p>
<script src="app.js"></script>`,
    );
    writeFileSync(
      join(this.app, "app.js"),
      `console.log("updater opened " + document.getElementById("v").textContent);
const show = () => (document.getElementById("note").textContent = "Note: " + (localStorage.getItem("note") ?? "none"));
document.getElementById("save").onclick = () => { localStorage.setItem("note", document.getElementById("text").value); show(); };
show();
// appos.checkForUpdate(), as the SDK sends it.
addEventListener("message", (e) => {
  if (e.data && e.data.type === "appos:check-update:reply") document.getElementById("checked").textContent = "Checked: " + e.data.status;
});
document.getElementById("check").onclick = () => parent.postMessage({ type: "appos:check-update", id: "c1" }, "*");`,
    );
    writeFileSync(
      join(this.app, "manifest.webmanifest"),
      JSON.stringify({
        name: NAME,
        version,
        appos: {
          did: this.did,
          update: this.updateUrl,
          ...(build !== undefined ? { build, channels: { beta: this.betaUrl } } : {}),
        },
      }),
    );
    await this.cli(
      "publish",
      this.app,
      "--key",
      key,
      "--out",
      this.out,
      "--no-build",
      ...(force ? ["--force"] : []),
      ...(channel ? ["--channel", channel] : []),
    );
    const file = build !== undefined ? `updater-${version}-${build}.swbn` : `updater-${version}.swbn`;
    return new Uint8Array(readFileSync(join(this.out, file)));
  }

  /** Rewrites updates.json by hand. */
  setVersions(versions: { version: string; src: string }[]) {
    writeFileSync(join(this.out, "updates.json"), JSON.stringify({ versions }));
  }
}

/** Stand-in for the sandbox's /__appos/fetch-update: https://updates-test.example.com → the local server. */
async function routeUpdates(page: Page) {
  await page.route(
    (url) => url.pathname === "/__appos/fetch-update",
    async (route) => {
      const req = route.request();
      const params = new URL(req.url()).searchParams;
      const cors = { "access-control-allow-origin": req.headers()["origin"] ?? "*", "cache-control": "no-store" };
      const target = new URL(params.get("url") ?? "about:blank");
      if (target.protocol !== "https:" || target.hostname !== HOST) {
        return route.fulfill({ status: 400, json: { error: `test proxy: not ${HOST}` }, headers: cors });
      }
      const res = await fetch(`${serverUrl}${target.pathname}`);
      if (!res.ok) return route.fulfill({ status: 404, json: { error: `nothing at ${target.href}` }, headers: cors });
      return route.fulfill({
        status: 200,
        body: Buffer.from(await res.arrayBuffer()),
        headers: {
          ...cors,
          "content-type": params.get("type") === "manifest" ? "application/json" : "application/octet-stream",
        },
      });
    },
  );
}

async function mockDid(page: Page, pub: Publisher, doc: () => unknown = () => pub.document()) {
  await page.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === pub.did,
    (route) => route.fulfill({ json: doc(), headers: { "cache-control": "no-store" } }),
  );
}

/** Tests drive checks themselves, or run the background scan every `scanMs`. */
async function scanEvery(page: Page, scanMs?: number) {
  await page.addInitScript((ms) => {
    const w = window as { __apposUpdateScan?: boolean; __apposUpdateIntervalMs?: number };
    if (ms) w.__apposUpdateIntervalMs = ms;
    else w.__apposUpdateScan = false;
  }, scanMs ?? 0);
}

/** Sets up a publisher with v1.0.0 installed and its note saved. */
async function installV1(page: Page, slug: string, { scanMs }: { scanMs?: number } = {}) {
  const pub = new Publisher(slug);
  const key = await pub.keygen("main");
  const v1 = await pub.publish("1.0.0", key);
  await routeUpdates(page);
  await mockDid(page, pub);
  await scanEvery(page, scanMs);
  await page.goto("/");
  await dropFile(page, "updater-1.0.0.swbn", v1);
  await openApp(page, NAME);
  const frame = appFrame(page);
  await expect(frame.getByText("Version 1.0.0")).toBeVisible();
  await frame.getByLabel("Note").fill("kept across updates");
  await frame.getByRole("button", { name: "Save" }).click();
  await expect(frame.getByText("Note: kept across updates")).toBeVisible();
  // Opening it checked for updates (there are none yet).
  await expect.poll(() => served.includes(`/apps/${slug}/updates.json`)).toBe(true);
  return { pub, key };
}

async function openInfo(page: Page) {
  await clickApp(page, NAME, { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  return page.getByRole("dialog", { name: NAME });
}

async function expectRunning(page: Page, version: string) {
  const frame = appFrame(page);
  await expect(frame.getByText(`Version ${version}`)).toBeVisible();
  await expect(frame.getByText("Note: kept across updates")).toBeVisible();
}

test("a closed app updates now, an open one too (it relaunches); data survives", async ({ page }) => {
  const { pub, key } = await installV1(page, "main");
  await pub.publish("1.1.0", key);

  // Closed: "Check for updates" downloads, verifies and swaps it in.
  await closeActiveTab(page);
  let info = await openInfo(page);
  // Opening v1 checked once already.
  await expect(info.getByTestId("update-status")).toHaveText(/^Last check: .*up to date\.$/);
  await expect(info.getByText(pub.updateUrl)).toBeVisible();
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 1\.1\.0 from 1\.0\.0 on /);
  await expect(info.getByTestId("app-version")).toHaveText("1.1.0");
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
  // The sandbox already holds 1.1.0, so the open goes straight to the app.
  await expect(page.locator(".app-tabs .app-tab.active")).toHaveAttribute("data-open-path", "direct");

  // Open: applied at once too; the open app relaunches with it.
  await pub.publish("1.2.0", key);
  await goHome(page);
  info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 1\.2\.0 from 1\.1\.0/);
  await expect(info.getByTestId("app-version")).toHaveText("1.2.0");
  await info.getByRole("button", { name: "Done" }).click();
  await page.locator(".app-tab", { hasText: NAME }).getByRole("link").click();
  await expectRunning(page, "1.2.0");
});

/** The versions the app's frame opened on, in order (its script logs each start). */
function versionsOpened(page: Page) {
  const opened: string[] = [];
  page.on("console", (m) => {
    const v = /^updater opened Version (.+)$/.exec(m.text())?.[1];
    if (v) opened.push(v);
  });
  return opened;
}

test("opening an app finds its update first and opens on it, with no relaunch", async ({ page }) => {
  const { pub, key } = await installV1(page, "onopen");
  await pub.publish("1.1.0", key);
  await closeActiveTab(page);
  served.length = 0;
  const opened = versionsOpened(page);
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
  expect(served.filter((p) => p.endsWith("/onopen/updater-1.1.0.swbn")).length).toBe(1);
  // 1.0.0 never ran, and the frame doesn't relaunch.
  await page.waitForTimeout(1500);
  expect(opened).toEqual(["1.1.0"]);

  // A reload brings the tab back, and its frame checks first too.
  await pub.publish("1.2.0", key);
  opened.length = 0;
  await page.reload();
  await expectRunning(page, "1.2.0");
  await page.waitForTimeout(1500);
  expect(opened).toEqual(["1.2.0"]);
});

test("a feed that doesn't answer holds the open only briefly; its update applies later", async ({ page }) => {
  const { pub, key } = await installV1(page, "slowfeed");
  await pub.publish("1.1.0", key);
  await closeActiveTab(page);
  // The feed answers after 4 s: the frame opens on 1.0.0 first, then relaunches with 1.1.0.
  await page.route(
    (url) => url.pathname === "/__appos/fetch-update" && url.searchParams.get("type") === "manifest",
    async (route) => {
      await new Promise((r) => setTimeout(r, 4000));
      await route.fallback();
    },
  );
  const opened = versionsOpened(page);
  const start = Date.now();
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
  expect(Date.now() - start).toBeLessThan(4000);
  await expectRunning(page, "1.1.0");
  expect(opened).toEqual(["1.0.0", "1.1.0"]);
});

test("the app asks for its newest build (appos.checkForUpdate): what its feed lists applies at once, whatever the setting", async ({ page }) => {
  const { pub, key } = await installV1(page, "asknow");
  // "ask": the background never installs it by itself; the app's own ask does.
  await goHome(page);
  let info = await openInfo(page);
  await info.getByLabel("Install updates").selectOption("ask");
  await info.getByRole("button", { name: "Done" }).click();
  await page.locator(".app-tab", { hasText: NAME }).getByRole("link").click();
  await pub.publish("1.1.0", key);
  await appFrame(page).getByRole("button", { name: "Check for update" }).click();
  await expectRunning(page, "1.1.0");
  // Nothing newer: it answers, and the app runs on.
  await appFrame(page).getByRole("button", { name: "Check for update" }).click();
  await expect(appFrame(page).getByText(/^Checked: none$/)).toBeVisible();
  await goHome(page);
  info = await openInfo(page);
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 1\.1\.0 from 1\.0\.0/);
});

test("the background scan updates apps while appOS is open", async ({ page }) => {
  // The scan's interval is 6 hours; here it is one second.
  const { pub, key } = await installV1(page, "scan", { scanMs: 1000 });
  await closeActiveTab(page);
  await pub.publish("1.1.0", key);
  const info = await openInfo(page);
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 1\.1\.0/, { timeout: 15_000 });
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
});

test("lower versions and an updates.json that lies about the version are ignored", async ({ page }) => {
  const { pub, key } = await installV1(page, "lower");
  await closeActiveTab(page);
  // An old 0.9.0 is published (and listed) after 1.0.0.
  await pub.publish("0.9.0", key);
  let info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  await expect(info.getByTestId("app-version")).toHaveText("1.0.0");

  // updates.json claims 2.0.0 but serves the 0.9.0 bundle.
  pub.setVersions([{ version: "2.0.0", src: "updater-0.9.0.swbn" }]);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(
    /Last check: failed .*says 2\.0\.0, but the bundle is 0\.9\.0/,
  );
  await expect(info.getByTestId("app-version")).toHaveText("1.0.0");
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
});

test("an update signed by a key the DID doesn't list is refused, and v1 keeps running", async ({ page }) => {
  const { pub } = await installV1(page, "wrongkey");
  const stranger = await pub.keygen("stranger");
  await pub.publish("1.1.0", stranger);
  await closeActiveTab(page);
  const info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(
    /Last check: failed .*does not list the key that signed this bundle/,
  );
  await expect(info.getByTestId("app-version")).toHaveText("1.0.0");
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
});

// stage() in src/lib/updates.ts runs the shell's signer check once, before the sandbox stores the update, and the
// store takes that answer: the shell resolves the DID once per update, first, and the sandbox once for its own check.
test("an update resolves its DID once in the shell, before its sandbox stores it, then once in the sandbox", async ({ page }) => {
  const { pub, key } = await installV1(page, "onecheck");
  await pub.publish("1.1.0", key);
  const asked: string[] = [];
  await page.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === pub.did,
    (route) => {
      asked.push(route.request().frame() === page.mainFrame() ? "shell" : "sandbox");
      return route.fallback();
    },
  );
  await closeActiveTab(page);
  const info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("app-version")).toHaveText("1.1.0");
  expect(asked).toEqual(["shell", "sandbox"]);
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
});

// The shell checks who signed an update before its sandbox stores it (src/lib/updates.ts stage). The sandbox would
// take it on the keys it pinned while the DID can't be read, and the shell, which pins none, would then refuse to swap
// it in, leaving the sandbox on a build the shell doesn't hold.
test("an update waits while its DID document can't be read, v1 keeps running, and it applies once the document is back", async ({ page }) => {
  const { pub, key } = await installV1(page, "diddown");
  await pub.publish("1.1.0", key);
  const down = (url: URL) => url.pathname === "/__appos/did" && url.searchParams.get("id") === pub.did;
  await page.route(down, (route) => route.fulfill({ status: 502, json: { error: "the publisher could not be asked" }, headers: { "cache-control": "no-store" } }));
  await closeActiveTab(page);
  const info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/Last check: failed .*Could not resolve .*Try again when online/);
  await expect(info.getByTestId("app-version")).toHaveText("1.0.0");
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");

  await page.unroute(down);
  await closeActiveTab(page);
  const again = await openInfo(page);
  await again.getByRole("button", { name: "Check for updates" }).click();
  await expect(again.getByTestId("app-version")).toHaveText("1.1.0");
  await again.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
});

test("a new key the DID lists but no trusted key endorsed is refused, with no takeover", async ({ page }) => {
  let listed: string[] = [];
  const pub = new Publisher("rotated");
  const key = await pub.keygen("main");
  listed = pub.multikeys.slice(0, 1);
  const v1 = await pub.publish("1.0.0", key);
  await routeUpdates(page);
  await mockDid(page, pub, () => pub.document(listed));
  await scanEvery(page);
  await page.goto("/");
  await dropFile(page, "updater-1.0.0.swbn", v1);
  await openApp(page, NAME);
  await appFrame(page).getByLabel("Note").fill("kept across updates");
  await appFrame(page).getByRole("button", { name: "Save" }).click();
  await closeActiveTab(page);

  // The update host and the DID document now name a new key, unendorsed.
  const next = await pub.keygen("next");
  listed = [pub.multikeys[1]];
  await pub.publish("1.1.0", next);
  const info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/Last check: failed .*hasn't seen.*by hand/);
  await info.getByRole("button", { name: "Done" }).click();
  // The pinned key still has to be listed for v1 to keep running.
  listed = pub.multikeys.slice(0, 1);
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
});

test('"ask" shows "Update available" and a badge, and installs on request', async ({ page }) => {
  const { pub, key } = await installV1(page, "ask");
  await closeActiveTab(page);
  let info = await openInfo(page);
  await info.getByLabel("Install updates").selectOption("ask");
  await pub.publish("1.1.0", key);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText("Update available: 1.1.0.");
  await expect(info.getByTestId("app-version")).toHaveText("1.0.0");
  await info.getByRole("button", { name: "Done" }).click();
  await openApps(page);
  await expect(homeIcon(page, NAME).locator(".update-badge")).toBeVisible();
  await openApps(page);
  await expect(homeIcon(page, NAME)).toHaveAttribute("aria-description", "Update available");

  // Opening it doesn't install it.
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
  await closeActiveTab(page);

  info = await openInfo(page);
  await info.getByRole("button", { name: "Update to 1.1.0" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 1\.1\.0/);
  await info.getByRole("button", { name: "Done" }).click();
  await openApps(page);
  await expect(homeIcon(page, NAME).locator(".update-badge")).toHaveCount(0);
  await openApp(page, NAME);
  await expectRunning(page, "1.1.0");
});

test('"off" never checks, on open or in the background', async ({ page }) => {
  // The background scan runs every second here.
  const { pub, key } = await installV1(page, "off", { scanMs: 1000 });
  await closeActiveTab(page);
  const info = await openInfo(page);
  await info.getByLabel("Install updates").selectOption("off");
  await info.getByRole("button", { name: "Done" }).click();
  // Let a check that started before the switch finish.
  await page.waitForTimeout(1500);
  await pub.publish("1.1.0", key);
  served.length = 0;
  await openApp(page, NAME);
  await expectRunning(page, "1.0.0");
  await closeActiveTab(page);
  await page.reload();
  await openApp(page, NAME);
  await page.waitForTimeout(5000);
  expect(served.filter((p) => p.includes("/apps/off/"))).toEqual([]);
  await expectRunning(page, "1.0.0");
});

test("a legacy 1.0.0 updates to 0.0.1 with a build, then builds order updates", async ({ page }) => {
  const { pub, key } = await installV1(page, "builds");
  await closeActiveTab(page);
  // The version text goes down; the build is what counts.
  await pub.publish("0.0.1", key, { build: 1 });
  const info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 0\.0\.1 \(1\) from 1\.0\.0 on /);
  await expect(info.getByTestId("app-version")).toHaveText("0.0.1 (1)");
  // A legacy 9.0.0 listed later never rolls it back.
  pub.setVersions([
    { version: "9.0.0", src: "updater-1.0.0.swbn" },
    { version: "0.0.1", build: 1, src: "updater-0.0.1-1.swbn" } as never,
  ]);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  await expect(info.getByTestId("app-version")).toHaveText("0.0.1 (1)");
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "0.0.1");
});

test("switching the channel in App info gets the beta build; back on stable it waits for a higher build", async ({ page }) => {
  const { pub, key } = await installV1(page, "channels");
  await closeActiveTab(page);
  await pub.publish("0.0.1", key, { build: 1 });
  let info = await openInfo(page);
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("app-version")).toHaveText("0.0.1 (1)");

  // A beta build: stable doesn't list it.
  await pub.publish("0.0.2-beta", key, { build: 2, channel: "beta" });
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  const channel = info.getByLabel("Channel");
  await expect(channel).toHaveValue("stable");
  await expect(channel.locator("option")).toHaveText(["Stable", "Beta", "Custom feed URL…"]);
  await channel.selectOption("beta");
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 0\.0\.2-beta \(2\) from 0\.0\.1 \(1\)/);
  await expect(info.getByTestId("app-version")).toHaveText("0.0.2-beta (2)");
  await expect(info.getByText(pub.betaUrl)).toBeVisible();
  await info.getByRole("button", { name: "Done" }).click();
  await openApp(page, NAME);
  await expectRunning(page, "0.0.2-beta");
  await closeActiveTab(page);

  // Back to stable: builds only go up, so 2 stays until stable has 3.
  info = await openInfo(page);
  await info.getByLabel("Channel").selectOption("stable");
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  await expect(info.getByTestId("app-version")).toHaveText("0.0.2-beta (2)");
  await expect(info.getByText(pub.updateUrl)).toBeVisible();
  await pub.publish("0.0.2", key, { build: 3 });
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 0\.0\.2 \(3\) from 0\.0\.2-beta \(2\)/);

  // A custom feed URL goes through the same URL rules.
  await info.getByLabel("Channel").selectOption("custom");
  await info.getByRole("textbox", { name: "Feed URL" }).fill("https://printer.local/updates.json");
  await info.getByRole("button", { name: "Use feed" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/not allowed: printer\.local is not a public host/);
  await expect(info.getByLabel("Channel")).toHaveValue("stable");
  // A real one: the beta feed by URL; nothing above build 3 there yet.
  await info.getByLabel("Channel").selectOption("custom");
  await info.getByRole("textbox", { name: "Feed URL" }).fill(pub.betaUrl);
  await info.getByRole("button", { name: "Use feed" }).click();
  await expect(info.getByTestId("update-status")).toHaveText(/up to date/);
  await expect(info.getByLabel("Channel")).toHaveValue("custom");
  await pub.publish("0.0.3-beta", key, { build: 4, channel: "beta" });
  await info.getByRole("button", { name: "Check for updates" }).click();
  await expect(info.getByTestId("update-last")).toHaveText(/^Updated to 0\.0\.3-beta \(4\)/);
});

test("apps without an update URL show no update settings", async ({ page }) => {
  await page.goto("/");
  const html = "<!doctype html><title>Plain</title><p>plain</p>";
  const { BundleBuilder } = await import("wbn");
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html" }, html);
  b.setPrimaryURL("/");
  await dropFile(page, "plain.wbn", b.createBundle());
  await clickApp(page, "Plain", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  const info = page.getByRole("dialog", { name: "Plain" });
  await expect(info.getByText("Source")).toBeVisible();
  await expect(info.getByRole("button", { name: "Check for updates" })).toHaveCount(0);
});

test("the sandbox's /__appos/fetch-update refuses what it should", async ({ request, baseURL }) => {
  const base = originForLabel("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const origin = new URL(baseURL!).origin;
  const get = (url: string, type = "manifest", headers: Record<string, string> = { origin }) =>
    request.get(`${base}/__appos/fetch-update?type=${type}&url=${encodeURIComponent(url)}`, { headers });
  // Not a dashboard: no answer.
  expect((await get("https://example.com/", "manifest", {})).status()).toBe(403);
  expect((await get("https://example.com/", "manifest", { origin: "https://evil.example" })).status()).toBe(403);
  for (const url of [
    "http://example.com/updates.json",
    "https://localhost/updates.json",
    "https://127.0.0.1/updates.json",
    "https://[::1]/updates.json",
    "https://169.254.169.254/latest/meta-data/",
    "https://example.com:8443/updates.json",
    "https://nas.local/updates.json",
  ]) {
    const res = await get(url);
    expect(res.status(), url).toBe(400);
    expect(res.headers()["access-control-allow-origin"]).toBe(origin);
  }
  expect((await get("https://example.com/", "other")).status()).toBe(400);
  // A real public host: example.com serves HTML, not an update manifest.
  const html = await get("https://example.com/");
  expect([502, 504]).toContain(html.status());
});

// Against the deployed sandbox: the real proxy fetches a real public JSON
// document (the demo app's did.json) for a dashboard origin.
test("live: /__appos/fetch-update fetches public https JSON with no mocks", async ({ request, baseURL }) => {
  test.skip(!process.env.VITE_APPOS_SANDBOX_ORIGIN, "needs the deployed sandbox");
  const base = originForLabel("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const origin = new URL(baseURL!).origin;
  const url = "https://simonfarshid.com/apps/notes/did.json";
  const res = await request.get(`${base}/__appos/fetch-update?type=manifest&url=${encodeURIComponent(url)}`, {
    headers: { origin },
  });
  expect(res.status()).toBe(200);
  expect(res.headers()["access-control-allow-origin"]).toBe(origin);
  expect(res.headers()["content-security-policy"]).toMatch(/sandbox/);
  expect((await res.json()).id).toBe("did:web:simonfarshid.com:apps:notes");
});
