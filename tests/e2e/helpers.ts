import { expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { BundleBuilder } from "wbn";

export const TODO_WBN = resolve(import.meta.dirname, "../../examples/todo.wbn");

/** Ports of the servers under test; see playwright.config.ts. */
export const PORT = process.env.APPOS_PORT ?? "10031";
export const SANDBOX_PORT = process.env.APPOS_SANDBOX_PORT ?? "10032";
export const DASHBOARD = `http://localhost:${PORT}`;
/** A production build of the dashboard (vite preview), for the PWA tests. */
export const PREVIEW_PORT = process.env.APPOS_PREVIEW_PORT ?? "10091";
export const PREVIEW = `http://localhost:${PREVIEW_PORT}`;
export const PREVIEW_DIR = resolve(import.meta.dirname, "../../dist-e2e");
/**
 * The dashboard's sandbox origin template, when it runs against a deployed
 * sandbox: VITE_APPOS_SANDBOX_ORIGIN='https://{key}.apps.auiusercontent.com'.
 */
const TEMPLATE = process.env.VITE_APPOS_SANDBOX_ORIGIN;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Matches a per-app sandbox origin. */
export const SANDBOX_ORIGIN_RE = TEMPLATE
  ? new RegExp(`^${TEMPLATE.split("{key}").map(escape).join("[a-z2-7]+")}$`)
  : new RegExp(`^http://[a-z2-7]+\\.localhost:${SANDBOX_PORT}$`);
/** Matches any URL on a sandbox origin, optionally at a path pattern. */
export function sandboxUrlRe(path = "(/.*)?"): RegExp {
  return new RegExp(SANDBOX_ORIGIN_RE.source.replace(/\$$/, `${path}$`));
}
/** The sandbox origin for an origin label. */
export function originForLabel(label: string): string {
  return TEMPLATE ? TEMPLATE.replace("{key}", label) : `http://${label}.localhost:${SANDBOX_PORT}`;
}

/** A sandbox origin to load the boot page from directly. */
export const SANDBOX_BASE = TEMPLATE
  ? TEMPLATE.replace("{key}", "test")
  : `http://localhost:${SANDBOX_PORT}`;

/** The iframe of the app tab on screen in the main window (others stay alive, hidden). */
export const ACTIVE_FRAME = ".app-pane.active:not(.side) iframe.app-frame";
export const appFrame = (page: Page) => page.frameLocator(ACTIVE_FRAME);
/** The iframe in the side window: a file an app opened, beside it on a wide screen (src/lib/windows.ts). */
export const SIDE_FRAME = ".app-pane.side iframe.app-frame";
export const sideFrame = (page: Page) => page.frameLocator(SIDE_FRAME);
/** The side window's bar: back, forward, the file's name, Open here, close. */
export const sideBar = (page: Page) => page.locator(".side-bar");
/** The selected app tab in the header; it carries the app's test hooks. */
export const activeTab = (page: Page) => page.locator(".app-tabs .app-tab.active");
/** The full-pane error of the app on screen. */
export const appError = (page: Page) => page.locator(".app-pane.active [role=alert] p");
/** Home's apps (decision 26: Home shows apps). */
export const appsSheet = (page: Page) => page.locator(".home .home-grid").filter({ visible: true });
/** Home (or the canvas launcher's), showing its apps (going Home first). */
async function homeView(page: Page, view: "Apps" | "Recent files") {
  // On the canvas, Home is in its launcher.
  const launcher = page.locator(".canvas-launcher .home");
  const home = (await launcher.isVisible()) ? launcher : (await goHome(page), page.locator(".home"));
  const other = view === "Apps" ? "Recent files" : "Apps";
  await expect(home.locator("#home-title")).toHaveText(/^(Apps|Recent files)$/);
  if ((await home.locator("#home-title").textContent()) !== view) await home.getByRole("button", { name: view, exact: true }).click();
  await expect(home.locator("#home-title")).toHaveText(view);
  await expect(home.getByRole("button", { name: other, exact: true })).toBeVisible();
  return home;
}
/** Home's apps (going Home first), once one is there. */
export async function openApps(page: Page) {
  const grid = appsSheet(page);
  if (await grid.isVisible()) return grid;
  await homeView(page, "Apps");
  await expect(grid).toBeVisible();
  return grid;
}
/** Home's Recent files (going Home first): the files-first list from before decision 26. */
export async function openRecentFiles(page: Page) {
  return homeView(page, "Recent files");
}
/** Opens an app from Apps (or right-clicks it for its menu). */
export async function clickApp(page: Page, name: string, opts?: Parameters<Locator["click"]>[0]) {
  await openApps(page);
  await homeIcon(page, name).click(opts);
}
/** An app's icon on Home (show it first: openApps). */
export const homeIcon = (page: Page, name: string) => appsSheet(page).getByRole("button", { name, exact: true });
/** A file on Home, by its title. */
export const homeFile = (page: Page, title: string) =>
  page.locator(".home .file-row-open").filter({ has: page.locator(".file-row-title", { hasText: new RegExp(`^${escape(title)}$`) }) });
/** appOS's own tab, first in the header: Home, and on Home its menu. */
export const homeTab = (page: Page) => page.getByRole("button", { name: "appOS", exact: true });
/** Back to the home screen through appOS's tab. */
export async function goHome(page: Page) {
  if (new URL(page.url()).pathname !== "/") await homeTab(page).click();
  await expect(page.locator(".home-tab")).toHaveClass(/active/);
}
/** Opens appOS's menu (Install appOS, the account, Dev), from anywhere. */
export async function openMenu(page: Page) {
  await goHome(page);
  await homeTab(page).click();
  const menu = page.getByRole("menu", { name: "appOS" });
  await expect(menu).toBeVisible();
  return menu;
}
/** Manage accounts' list of signed-in accounts. */
export const accountList = (page: Page) => page.getByRole("list", { name: "Accounts" });
/** The appOS Cloud account's row in Manage accounts. */
export const cloudAccount = (page: Page) => accountList(page).getByRole("listitem").filter({ hasText: "appOS Cloud" });
/** Manage accounts → Add account: the host choices (appOS Cloud, Custom…). */
export async function addAccount(page: Page) {
  await page.goto("/accounts");
  await page.getByRole("button", { name: "Add account" }).click();
  return page.getByRole("region", { name: "Add account" });
}
/** Add account → appOS Cloud: off to the accounts provider's sign-in. */
export async function startCloudSignIn(page: Page) {
  await (await addAccount(page)).getByRole("button", { name: /^appOS Cloud/ }).click();
}
/** Signs in to the appOS Cloud as `who` on the cloud suites' mock accounts page, then goes Home. */
export async function signInToCloud(page: Page, who: string) {
  await startCloudSignIn(page);
  await page.getByLabel("Sign in as").fill(who);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(cloudAccount(page)).toBeVisible();
  await page.goto("/");
  await expect(page.locator(".home")).toBeVisible();
}
/** A host's sign-in metadata (RFC 8414), as an appOS host serves it at /.well-known/oauth-authorization-server. */
export const hostMetadata = (origin: string, extra: Record<string, unknown> = {}) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/appos-host/authorize`,
  token_endpoint: `${origin}/appos-host/v1/token`,
  response_types_supported: ["code"],
  code_challenge_methods_supported: ["S256"],
  dpop_signing_alg_values_supported: ["ES256"],
  authorization_response_iss_parameter_supported: true,
  ...extra,
});
/** Add account → Custom…: types the host's address and presses Enter; the host's sign-in is next. */
export async function startHostSignIn(page: Page, address: string) {
  const add = await addAccount(page);
  await add.getByRole("button", { name: /^Custom/ }).click();
  await add.getByLabel("Host address").fill(address);
  await add.getByLabel("Host address").press("Enter");
}
/** A host's account row in Manage accounts, by the host's name ("home.test", "localhost:8787"). */
export const hostAccountRow = (page: Page, host: string) => accountList(page).getByRole("listitem", { name: ` on ${host}` });
/** Closes the selected app tab. */
export async function closeActiveTab(page: Page) {
  await page.locator(".app-tabs .app-tab.active .app-tab-close").click();
}

/** Drops a file on the page the way a user would, through drag events. */
export async function dropFile(page: Page, name: string, bytes: Uint8Array) {
  // Right after a load the shell may not have mounted its drop listener yet.
  await page.locator(".shell > .main").waitFor();
  await page.evaluate(
    ({ name, b64 }) => {
      const bin = atob(b64);
      const data = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
      const dt = new DataTransfer();
      dt.items.add(new File([data], name, { type: "application/webbundle" }));
      const target = document.elementFromPoint(innerWidth / 2, innerHeight / 2) ?? document.body;
      for (const type of ["dragenter", "dragover", "drop"]) {
        target.dispatchEvent(
          new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }),
        );
      }
    },
    { name, b64: Buffer.from(bytes).toString("base64") },
  );
}

/** Drops a .wbn on the home screen and waits for it in Apps. */
export async function installByDrop(page: Page, path = TODO_WBN, appName = "Todo") {
  await dropFile(page, basename(path), readFileSync(path));
  await expect(page.getByText(`Added ${appName}`)).toBeVisible();
  await openApps(page);
  await expect(homeIcon(page, appName)).toBeVisible();
}

/** Opens an installed app from Apps on Home. */
export async function openApp(page: Page, appName = "Todo") {
  await (await openApps(page)).getByRole("button", { name: appName, exact: true }).click();
  await expect(page).toHaveURL(/\/apps\/[\w-]+$/);
}

/** A minimal bundle with no icon, so the home screen shows a monogram. */
export function iconlessBundle(title: string): Uint8Array {
  const html = `<!doctype html><title>${title}</title><body><button>Add</button></body>`;
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html; charset=utf-8" }, html);
  b.setPrimaryURL("/");
  return b.createBundle();
}

/** The canvas launcher (Home on the canvas), opened from its appOS button. */
/**
 * After a pick in the canvas launcher: the place tool is armed. A click
 * opens the window at its default size, centred there (default: the
 * canvas's centre).
 */
export async function placeWindow(page: Page, at?: { x: number; y: number }) {
  const tool = page.getByTestId("place-tool");
  await expect(tool).toBeVisible();
  const box = (await page.getByTestId("canvas").boundingBox())!;
  await page.mouse.click(at?.x ?? box.x + box.width / 2, at?.y ?? box.y + box.height / 2);
  await expect(tool).toBeHidden();
}

export async function openLauncher(page: Page) {
  const launcher = page.getByRole("dialog", { name: "Launcher" });
  if (!(await launcher.isVisible())) await page.locator(".canvas-home").click();
  await expect(launcher).toBeVisible();
  return launcher;
}
