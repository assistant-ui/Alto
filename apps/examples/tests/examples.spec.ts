import { expect, test, type Page } from "@playwright/test";

// Each example, opened in the gallery, does what its README says, in a real embed.
const app = (page: Page) => page.frameLocator(".app-body iframe");

// The host's light or dark reaches an app as its frame's color-scheme, which WebKit and Chrome from 159 make the app's
// own prefers-color-scheme. Playwright's Chromium is older, so the @scheme tests skip there and run in WebKit
// (playwright.config.ts).
function skipOldChromium({ browserName, browser }: { browserName: string; browser: { version(): string } }) {
  const major = Number(browser.version().split(".")[0]);
  test.skip(browserName === "chromium" && major < 159, `Chromium ${major} doesn't pass an iframe's color-scheme to the app's prefers-color-scheme`);
}

// The apps' dark background, Tailwind's neutral-950, as the browser computes it.
const DARK_BG = /^oklch\(0\.145 0 /;

async function ask(page: Page, prompt = "hi") {
  await app(page).getByLabel("Prompt").fill(prompt);
  await app(page).getByRole("button", { name: "Ask" }).click();
}

test("hello, an app alone, runs in the sandbox in the gallery's own host", async ({ page }) => {
  await page.goto("/#/hello");
  await expect(app(page).getByRole("heading")).toHaveText("Hello from an appOS app");
  await expect(app(page).getByText(/apps\.auiusercontent\.com/)).toBeVisible();
  await app(page).getByRole("button", { name: "Clicked 0 times" }).click();
  await expect(app(page).getByRole("button", { name: "Clicked 1 time" })).toBeVisible();
});

test("color-scheme follows the host live", { tag: "@scheme" }, async ({ page, browserName, browser }) => {
  skipOldChromium({ browserName, browser });
  await page.goto("/#/color-scheme");
  await page.getByRole("radio", { name: "dark" }).check();
  await expect(app(page).getByRole("heading")).toContainText("Dark");
  await expect(app(page).locator("body")).toHaveCSS("background-color", DARK_BG);
  await page.getByRole("radio", { name: "light" }).check();
  await expect(app(page).getByRole("heading")).toContainText("Light");
  await expect(app(page).locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
});

test("ai streams from the page's service", async ({ page }) => {
  await page.goto("/#/ai");
  await ask(page, "streaming works");
  await expect(app(page).getByText("You said: “streaming works”")).toBeVisible();
});

test("ai-gateway without a key answers unavailable", async ({ page }) => {
  await page.goto("/#/ai-gateway");
  await ask(page);
  await expect(app(page).getByText("This site has no AI key set up.")).toBeVisible();
});

test("permissions asks in the host's own UI", async ({ page }) => {
  await page.goto("/#/permissions");
  await ask(page);
  const dialog = page.getByRole("alertdialog", { name: "Permission" });
  await expect(dialog).toContainText("wants to use ai");
  await dialog.getByRole("button", { name: "Don't allow" }).click();
  await expect(app(page).getByText(/^denied: /)).toBeVisible();
  await page.reload();
  await ask(page, "allowed");
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow", exact: true }).click();
  await expect(app(page).getByText("You said: “allowed”")).toBeVisible();
});

test("permission-dialog asks in <AppOSApp>'s own dialog", async ({ page }) => {
  await page.goto("/#/permission-dialog");
  await ask(page);
  const dialog = page.getByRole("dialog", { name: "Permission" });
  await expect(dialog).toContainText("wants to");
  await dialog.getByRole("button", { name: "Don't allow" }).click();
  await expect(app(page).getByText(/^denied: /)).toBeVisible();
  await page.reload();
  await ask(page, "allowed");
  await page.getByRole("dialog", { name: "Permission" }).getByRole("button", { name: "Allow", exact: true }).click();
  await expect(app(page).getByText("You said: “allowed”")).toBeVisible();
});

test("spend-limit stops the app over its limit", async ({ page }) => {
  await page.goto("/#/spend-limit");
  const over = app(page).getByText(/^over-limit: /);
  for (let i = 0; i < 10 && !(await over.isVisible()); i++) {
    await ask(page, `question ${i} ${"padding ".repeat(20)}`);
    await expect(app(page).getByText(/^You said|^[a-z-]+: /).first()).toBeVisible();
    await expect(app(page).getByRole("button", { name: "Ask" })).toBeEnabled();
    await page.waitForTimeout(300);
  }
  await expect(over).toContainText("($0.01/day)");
});

test("ai-errors passes the service's code to the app", async ({ page }) => {
  await page.goto("/#/ai-errors");
  await page.getByRole("radio", { name: "rate-limited" }).check();
  await ask(page);
  await expect(app(page).getByText("rate-limited: Too many requests. Try again in 20 s.")).toBeVisible();
  await page.getByRole("radio", { name: "answer" }).check();
  await ask(page, "back");
  await expect(app(page).getByText("You said: “back”")).toBeVisible();
});

test("error-reports reach the console and the server", async ({ page }) => {
  await page.goto("/#/error-reports");
  await app(page).getByRole("button", { name: "Throw" }).click();
  await app(page).getByRole("button", { name: "Load notes" }).click();
  await expect(page.locator(".panel pre").first()).toContainText("The click handler crashed");
  const received = page.locator(".panel pre").nth(1);
  await expect(received).toContainText("uncaught", { timeout: 20_000 });
  await expect(received).toContainText("notes-didnt-load");
});

test("without-react embeds with embedApp and updates live", { tag: "@scheme" }, async ({ page, browserName, browser }) => {
  skipOldChromium({ browserName, browser });
  await page.goto("/#/without-react");
  await expect(page.locator(".toolbar span")).toHaveText("Without React is running on its own origin.");
  await page.getByRole("button", { name: "Dark" }).click();
  await expect(app(page).getByText(/^Running on /)).toContainText("dark mode");
  await expect(app(page).locator("body")).toHaveCSS("background-color", DARK_BG);
});

test("inspect reads the bundle before running it", async ({ page }) => {
  await page.goto("/#/inspect");
  await expect(page.getByText("Sunrise", { exact: true })).toBeVisible();
  await expect(page.locator(".panel img")).toHaveAttribute("src", /^data:/);
  await page.getByRole("button", { name: "Open Sunrise" }).click();
  await expect(app(page).getByRole("heading")).toHaveText("Sunrise");
});

// The open file's code, from @pierre/diffs (in its shadow root, which Playwright's CSS locators enter).
const code = (page: Page) => page.locator(".source-pane .code pre");
const tree = (page: Page) => page.locator(".source-pane .files");

const sidebar = (page: Page) => page.locator(".side .tree");

test("the sidebar is a tree of feature areas, each example a file in its area's folder", async ({ page }) => {
  await page.goto("/#/hello");
  const hello = sidebar(page).locator('[role=treeitem][data-item-path="Packing/React and Vite"]');
  await expect(hello).toHaveAttribute("aria-selected", "true");
  await sidebar(page).getByRole("treeitem", { name: "Spend limit" }).click();
  await expect(page).toHaveURL(/#\/spend-limit$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Spend limit");
  // A folder collapses: its examples leave the tree, the others stay.
  await sidebar(page).getByRole("treeitem", { name: "Packing" }).click();
  await expect(hello).toHaveCount(0);
  await expect(sidebar(page).getByRole("treeitem", { name: "AI in an app" })).toBeVisible();
  // The URL picks the example in the tree too.
  await page.goto("/#/ai");
  await expect(sidebar(page).locator('[role=treeitem][data-item-path="AI/AI in an app"]')).toHaveAttribute("aria-selected", "true");
});

const views = (page: Page) => page.getByRole("tablist", { name: "View" }).getByRole("tab");
const inTree = (page: Page, path: string) => tree(page).locator(`[role=treeitem][data-item-path="${path}"]`);

// An app alone has the tabs App and Source; a host and an app have App, Host Source and App Source, one per package,
// with no other header. A file's URL opens the tab of its package.
const APP_ALONE = ["hello", "nextjs", "pack"];

test("every example's Source tabs are its codebases: Source alone, or Host Source and App Source", async ({ page }) => {
  await page.goto("/#/hello");
  const slugs = await page.locator(".picker optgroup:not([label^=Docs]) option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  for (const slug of slugs) {
    await page.goto(`/#/${slug}`);
    await expect(page.getByRole("tablist", { name: "Codebase" })).toHaveCount(0);
    if (APP_ALONE.includes(slug)) {
      await expect(views(page)).toHaveText(["App", "Source"]);
      await views(page).nth(1).click();
      await expect(page.locator(".file-head .path")).toHaveText(/^app\//);
    } else {
      await expect(views(page)).toHaveText(["App", "Host Source", "App Source"]);
      await page.getByRole("tab", { name: "Host Source" }).click();
      await expect(page.getByRole("tab", { name: "Host Source" })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".file-head .path")).toHaveText(/^host\/src\/host\.tsx?$/);
      await expect(code(page)).toContainText("@assistant-ui/appos-host");
      for (const path of ["package.json", "index.html", "vite.config.ts", "tsconfig.json"]) await expect(inTree(page, path)).toBeVisible();
      await expect(inTree(page, "README.md")).toHaveCount(0);
      await page.getByRole("tab", { name: "App Source" }).click();
      await expect(page.getByRole("tab", { name: "App Source" })).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("tab", { name: "Host Source" })).toHaveAttribute("aria-selected", "false");
      await expect(page.locator(".file-head .path")).toHaveText(/^app\//);
    }
    await expect(inTree(page, "package.json")).toBeVisible();
    await expect(inTree(page, "index.html").or(inTree(page, "next.config.ts")).or(inTree(page, "site/index.html"))).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: "node_modules" })).toHaveCount(0);
    await expect(inTree(page, "src/host.tsx")).toHaveCount(0);
  }
});

test("a file's URL opens the Source tab of its package", async ({ page }) => {
  await page.goto("/#/ai/host/src/echo-model.ts");
  await expect(page.getByRole("tab", { name: "Host Source" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".file-head .path")).toHaveText("host/src/echo-model.ts");
  await page.goto("/#/ai/app/main.tsx");
  await expect(page.getByRole("tab", { name: "App Source" })).toHaveAttribute("aria-selected", "true");
  await expect(code(page)).toContainText("appos.LanguageModel.create()");
});

test("App and Source are tabs, App first", async ({ page }) => {
  await page.goto("/#/hello");
  await expect(page.getByRole("tab", { name: "App", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".app-pane")).toBeVisible();
  await expect(page.locator(".source-pane")).toHaveCount(0);
  await page.getByRole("tab", { name: "Source" }).click();
  await expect(page).toHaveURL(/#\/hello\/.+/);
  await expect(page.locator(".app-pane")).toBeHidden();
  await expect(code(page)).toBeVisible();
  // The sidebar lists the examples only; the file tree sits beside the code, in the Source pane.
  const [t, c] = [await tree(page).boundingBox(), await page.locator(".source-pane .code").boundingBox()];
  expect(t!.x + t!.width).toBeLessThanOrEqual(c!.x + 1);
  await page.getByRole("tab", { name: "App", exact: true }).click();
  await expect(page.locator(".app-pane")).toBeVisible();
});

test("the file tree opens a file in the code pane, and the URL selects it in the tree", async ({ page }) => {
  await page.goto("/#/nextjs");
  await page.getByRole("tab", { name: "Source" }).click();
  const route = tree(page).getByRole("treeitem", { name: "route.ts" });
  await route.click();
  await expect(page).toHaveURL(/#\/nextjs\/app\/src\/app\/api\/hello\/route\.ts$/);
  await expect(page.locator(".file-head .path")).toHaveText("app/src/app/api/hello/route.ts");
  await expect(route).toHaveAttribute("aria-selected", "true");
  await expect(code(page)).toContainText("export");
  await page.goto("/#/nextjs/app/next.config.ts");
  await expect(code(page)).toContainText("withAppOS");
  await expect(tree(page).getByRole("treeitem", { name: "next.config.ts" })).toHaveAttribute("aria-selected", "true");
  await expect(route).not.toHaveAttribute("aria-selected", "true");
});

test("an example's essential lines are highlighted, and its tab opens on the first file that has them", async ({ page }) => {
  await page.goto("/#/permissions");
  await page.getByRole("tab", { name: "Host Source" }).click();
  await expect(page.locator(".file-head .path")).toHaveText("host/src/host.tsx");
  const bg = (n: number) => code(page).locator(`[data-line="${n}"]`).evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(code(page).locator('[data-line="11"]')).toContainText("const onPermissionRequest");
  const [plain, essential] = [await bg(10), await bg(11)];
  expect(essential).not.toBe(plain);
  expect(await bg(20)).toBe(essential);
  expect(await bg(21)).toBe(plain);
  await expect(page.locator(".file-picker option", { hasText: "●" })).toHaveText(["host/src/host.tsx ●"]);
  await page.goto("/#/hello");
  await page.getByRole("tab", { name: "Source" }).click();
  await expect(page.locator(".file-head .path")).toHaveText("app/main.tsx");
});

test("a README link opens that file of the example", async ({ page }) => {
  await page.goto("/#/permissions");
  await page.locator(".prose").getByRole("link", { name: "a copy of the one from \"AI in an app\"" }).click();
  await expect(page).toHaveURL(/#\/permissions\/app\/main\.tsx$/);
  await expect(page.locator(".file-head .path")).toHaveText("app/main.tsx");
  await expect(code(page)).toContainText("appos.LanguageModel.create()");
});

test("on a phone the file tree is a picker in the Source pane", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 874 });
  await page.goto("/#/nextjs/app/next.config.ts");
  await expect(tree(page)).toBeHidden();
  const picker = page.getByRole("combobox", { name: "File" });
  await picker.selectOption("app/src/app/api/hello/route.ts");
  await expect(page).toHaveURL(/#\/nextjs\/app\/src\/app\/api\/hello\/route\.ts$/);
  await expect(code(page)).toContainText("export");
});

test("frame shows the app's name, and its own words for an error", async ({ page }) => {
  await page.goto("/#/frame");
  await expect(page.locator(".app-body .toolbar strong")).toHaveText("Sunrise");
  await expect(app(page).getByRole("heading")).toHaveText("Sunrise");
  await page.getByRole("radio", { name: "A page, not a bundle" }).check();
  await expect(page.locator(".app-body .toolbar .error")).toHaveText("That file isn't an app.");
});

test("pack runs a hand-written page that pack() packed as it is", async ({ page }) => {
  await page.goto("/#/pack");
  await expect(app(page).getByRole("heading")).toHaveText("Packed as written");
  await expect(app(page).getByText(/^It runs on its own origin, .+\.apps\.auiusercontent\.com\.$/)).toBeVisible();
});

test("nextjs runs its prerendered page and its route handler", async ({ page }) => {
  await page.goto("/#/nextjs");
  await expect(app(page).getByRole("heading")).toHaveText("A Next.js app");
  await app(page).getByRole("button", { name: "Greet" }).click();
  await expect(app(page).getByText(/^Hello, appOS! Answered at/)).toBeVisible();
});

test("the Docs pages are the sidebar's Docs folder", async ({ page }) => {
  // Tall enough for the whole tree: a click on the tree scrolls its selected row into view first, which would move a
  // row scrolled in to reach it out from under the pointer.
  await page.setViewportSize({ width: 1280, height: 1400 });
  await page.goto("/#/hello");
  await page.locator('.side [role=treeitem][data-item-path="Docs/What is appOS"]').click();
  await expect(page).toHaveURL(/#\/what-is-appos$/);
  await expect(page.getByRole("heading", { level: 1, name: "What is appOS" })).toBeVisible();
  await expect(page.getByRole("img", { name: "Hosted web apps compared with appOS" })).toBeVisible();
  await page.getByRole("link", { name: "embeds the app" }).click();
  await expect(page).toHaveURL(/#\/embed-an-app$/);
  await expect(page.getByRole("heading", { level: 1, name: "Embed an app in your website" })).toBeVisible();
  await page.goto("/#/cloud/limits");
  await expect(page.getByRole("heading", { level: 1, name: "Cloud backends" })).toBeVisible();
  await expect(page.locator(".side [role=treeitem][data-item-path=\"Docs/Spec/Cloud backends\"]")).toHaveAttribute("aria-selected", "true");
  await page.getByRole("link", { name: "LiveWorkers" }).first().click();
  await expect(page).toHaveURL(/#\/live-workers(\/[\w-]+)?$/);
  await page.locator('.side [role=treeitem][data-item-path="Docs/File format"]').click();
  await expect(page).toHaveURL(/#\/file-format$/);
  await expect(page.getByRole("heading", { level: 1, name: "File format" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "The header", exact: true })).toBeVisible();
});
