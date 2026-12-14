// Screenshots of every example with its app running, then of its Source: desktop in Chromium, phone in WebKit.
//
//   node scripts/shots.ts <out dir> <base URL> [slug…]
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, devices, webkit, type Browser } from "@playwright/test";

// The base URL is always named: a default would shoot whatever gallery happens to run on that port.
const [outArg, base, ...only] = process.argv.slice(2);
if (!outArg || !base) {
  console.error("Usage: node scripts/shots.ts <out dir> <base URL> [slug…]");
  process.exit(1);
}
const out = resolve(outArg);
mkdirSync(out, { recursive: true });

const targets: { name: string; launch: () => Promise<Browser>; context: Parameters<Browser["newContext"]>[0] }[] = [
  { name: "desktop", launch: () => chromium.launch(), context: { viewport: { width: 1440, height: 1000 } } },
  { name: "phone", launch: () => webkit.launch(), context: { ...devices["iPhone 15 Pro"], viewport: { width: 402, height: 874 } } },
];

for (const target of targets) {
  const browser = await target.launch();
  const page = await (await browser.newContext(target.context)).newPage();
  await page.goto(base);
  const slugs = only.length ? only : await page.locator(".picker option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  for (const slug of slugs) {
    await page.goto(`${base}/#/${slug}`);
    await page.reload();
    // The app has run once its frame is visible: <AppOSApp> and embedApp hide it until the app's page loaded.
    const frame = page.locator(".app-body iframe");
    if (await frame.count()) await frame.waitFor({ state: "visible", timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(500);
    const file = resolve(out, `${slug}-${target.name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log(file);
    // Then its first Source tab (Source, or Host Source): the file tree and the code (@pierre/diffs draws it in a shadow
    // root).
    await page.getByRole("tablist", { name: "View" }).getByRole("tab").nth(1).click();
    await page.locator(".source-pane .code pre").waitFor({ timeout: 10_000 });
    await page.waitForTimeout(300);
    const source = resolve(out, `${slug}-${target.name}-source.png`);
    await page.screenshot({ path: source, fullPage: true });
    console.log(source);
  }
  await browser.close();
}
