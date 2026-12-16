// The whole path through appOS's real shell, in headless Chrome: add apposd as an account (its approve page, the
// password), make it where new files go, install Markdown from its production bundle, make a file on apposd, type into
// it (the app's own calls, with its app token), then reload and read the text back.
//
//   node packages/apposd/scripts/shell-check.mjs
//
// Needs, running: apposd (`node packages/apposd/src/cli.ts start --port 8788`), and in this checkout `pnpm dev` (the
// shell, on localhost:10031) and `pnpm sandbox` (apps' frames, on *.localhost:10032). Playwright and Chrome come from
// this checkout's root. Env: HOST (http://localhost:8788), SHELL_URL (http://localhost:10031), PASSWORD (asked on
// stdin if unset), SHOTS (a folder for screenshots). Exits 0 when the text came back, 1 otherwise.
//
// Against appOS's production shell, which only lets members in: PROFILE keeps a Chrome profile in that folder, and
// HEADED=1 shows the window, so you sign in to appOS once there (by email works; Google may refuse a driven browser):
//
//   HEADED=1 PROFILE=~/.apposd-check SHELL_URL=https://appos.assistant-ui.workers.dev \
//     HOST=https://mac.your-tailnet.ts.net node packages/apposd/scripts/shell-check.mjs
//
// The account and the shell's local network permission live in that profile only, not your own browser's.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";

const { chromium } = createRequire(join(import.meta.dirname, "../../../package.json"))("playwright");
const HOST = process.env.HOST ?? "http://localhost:8788";
const SHELL = process.env.SHELL_URL ?? "http://localhost:10031";
const SHOTS = process.env.SHOTS;
const MARKDOWN = "https://appos.assistant-ui.workers.dev/apps/markdown/updates.json";
const password = process.env.PASSWORD ?? (await createInterface({ input: process.stdin, output: process.stderr }).question("apposd's password: "));
const step = (s) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${s}`);
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const feed = await (await fetch(MARKDOWN)).json();
const bundle = feed.versions[0].src;
const PROFILE = process.env.PROFILE;
const headless = process.env.HEADED !== "1";
const options = { channel: "chrome", headless, viewport: { width: 1280, height: 800 } };
const context = PROFILE ? await chromium.launchPersistentContext(resolve(PROFILE), options) : await (await chromium.launch(options)).newContext(options);
// What you'd allow when Chrome asks whether appOS may reach your local network (a tailnet host is one).
await context.grantPermissions(["local-network-access"], { origin: new URL(SHELL).origin });
const page = context.pages()[0] ?? (await context.newPage());
page.on("pageerror", (e) => console.log(`  page error: ${e.message.slice(0, 300)}`));
page.on("response", (r) => {
  if (r.url().startsWith(HOST)) console.log(`  apposd ${r.request().method()} ${new URL(r.url()).pathname} -> ${r.status()}`);
});
page.setDefaultTimeout(60_000);
const shot = (name) => (SHOTS ? page.screenshot({ path: join(SHOTS, `${name}.png`) }) : undefined);
const text = `Hello from apposd, ${Date.now()}.`;

try {
  step("add apposd as an account");
  await page.goto(`${SHELL}/accounts`);
  const addAccount = page.getByRole("button", { name: "Add account" });
  const signIn = page.locator("#sign-in");
  await addAccount.or(signIn).first().waitFor();
  if (await signIn.isVisible()) {
    if (headless) throw new Error("This shell asks you to sign in to appOS first: run again with HEADED=1 and PROFILE=<a folder>, and sign in in the window.");
    step("sign in to appOS in the window (waiting up to 30 minutes)");
    await addAccount.waitFor({ timeout: 1_800_000 });
  }
  await addAccount.click();
  await page.getByRole("button", { name: /Custom/ }).click();
  await page.getByLabel("Host address").fill(HOST);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.waitForURL(`${HOST}/authorize**`);
  await shot("1-approve");
  await page.fill("#password", password);
  await page.getByRole("button", { name: "Approve" }).click();
  await page.waitForURL(`${SHELL}/accounts**`);
  const host = new URL(HOST).host;
  await page.getByText(host).first().waitFor();
  await page.getByRole("button", { name: "Make default" }).first().click();
  await page.getByTitle("New files go here").first().waitFor();
  await shot("2-account");

  step(`install Markdown ${feed.versions[0].version}`);
  await page.goto(`${SHELL}/home?install=${encodeURIComponent(bundle)}`);
  const install = page.getByRole("button", { name: "Install and open" });
  await install.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.includes("Install and open") && !b.disabled));
  await install.click();
  await page.waitForURL(/\/apps\//, { timeout: 120_000 });

  step(`make a file on ${host} and type into it`);
  await page.getByRole("button", { name: "New file" }).click();
  await page.getByText("New Markdown file").waitFor();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const editor = page.frameLocator("iframe").first().locator("[contenteditable=true], textarea").first();
  await editor.waitFor({ timeout: 120_000 });
  await editor.click();
  const saved = page.waitForResponse(
    (r) => r.url().startsWith(`${HOST}/api/cloud/app/v1/`) && r.url().endsWith("/_rpc") && r.request().method() === "POST" && r.status() === 200,
    {
      timeout: 60_000,
    },
  );
  await page.keyboard.type(text, { delay: 10 });
  await saved;
  await shot("3-typed");

  step("reload and read it back");
  await page.reload();
  await page.frameLocator("iframe").first().getByText(text).first().waitFor({ timeout: 120_000 });
  await shot("4-reloaded");
  console.log("PASS: the text came back from apposd.");
} catch (e) {
  console.log(`FAIL: ${e instanceof Error ? e.message.split("\n").slice(0, 4).join("\n") : e}`);
  await shot("failed")?.catch(() => {});
  process.exitCode = 1;
} finally {
  await (context.browser() ?? context).close();
}
