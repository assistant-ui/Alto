// One app's page inside another's (appos.embed, src/lib/embeds.ts): the shell runs it over the slot the showing app
// keeps, sizes the slot to it, and hands it what is selected there (appos.setSelection), stamped with the app. Only a
// page its app lists in appos.embeddable shows, and the showing app's page never holds the other app's frame.
import { expect, test, type Page } from "@playwright/test";
import { build } from "vite";
import { packFiles } from "../../src/lib/pack";
import { appFrame, dropFile, openApp, openApps } from "./helpers";

const enc = new TextEncoder();

/** A fixture's script (app-embed/<name>.ts) with appos-client in it, as one module. */
async function script(name: string): Promise<string> {
  const out = await build({
    configFile: false,
    logLevel: "error",
    build: { write: false, minify: false, lib: { entry: new URL(`./app-embed/${name}.ts`, import.meta.url).pathname, formats: ["es"], fileName: name } },
  });
  const chunk = (Array.isArray(out) ? out[0]! : out) as { output: { type: string; code?: string }[] };
  return chunk.output.find((o) => o.type === "chunk")!.code!;
}

function app(name: string, body: string, js: string, appos: Record<string, unknown> = {}): Uint8Array {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title><style>body{margin:0;font:14px system-ui}</style></head>
<body ${body}<script type="module">${js}</script></body></html>`;
  return packFiles([
    { path: "/index.html", body: enc.encode(html) },
    { path: "/manifest.webmanifest", body: enc.encode(JSON.stringify({ name, version: "1.0.0", start_url: "/", appos })) },
  ]);
}

/** The DID this device gave an app it signed on install. */
const didOf = (page: Page, name: string) =>
  page.evaluate(
    (name) =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open("appos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction("apps").objectStore("apps").getAll();
          all.onsuccess = () => resolve((all.result as { name: string; bundleId: string }[]).find((a) => a.name === name)!.bundleId);
        };
      }),
    name,
  );

test("an app shows another app's page in its slot, and that page hears what is selected there", async ({ page }) => {
  const [paneJs, hostJs] = await Promise.all([script("pane"), script("host")]);
  await page.goto("/");
  await dropFile(page, "quoter.wbn", app("Quoter", `><p id="sel">waiting</p><div style="height:60px"></div>`, paneJs, { embeddable: ["/pane"] }));
  await expect((await openApps(page)).getByRole("button", { name: "Quoter", exact: true })).toBeVisible();
  const did = await didOf(page, "Quoter");
  await dropFile(
    page,
    "embedder.wbn",
    app(
      "Embedder",
      `data-pane="${did}"><p>Above the slot</p><div id="slot" style="margin:0 16px"></div><div id="unlisted"></div>
<button id="select">Select</button><button id="clear">Clear</button><button id="remove">Remove</button>`,
      hostJs,
    ),
  );
  await openApp(page, "Embedder");
  const host = appFrame(page);
  await expect(host.getByText("Above the slot")).toBeVisible();

  // The listed page shows, loaded, over the slot; the unlisted one never does.
  await expect(page.locator(".app-pane.active .app-embed.loaded")).toBeVisible();
  const embed = page.locator(".app-pane.active .app-embed");
  await expect(embed).toHaveCount(1);
  const pane = page.frameLocator(".app-pane.active .app-embed iframe");
  await expect(pane.locator("#sel")).toHaveText("none");

  // The slot takes the page's height (its body's), and the page sits on it.
  const slot = host.locator("#slot");
  await expect.poll(async () => (await slot.boundingBox())?.height).toBeGreaterThan(70);
  const [s, e] = [(await slot.boundingBox())!, (await embed.boundingBox())!];
  for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(s[k] - e[k])).toBeLessThan(1.5);
  // The showing app's page holds no frame of the other app's.
  expect(await host.locator("iframe").count()).toBe(0);

  // What is selected there, with the app that says so.
  await host.getByRole("button", { name: "Select" }).click();
  await expect(pane.locator("#sel")).toHaveText("Embedder|notes/plan.md|2-3|line two\nline three");
  await host.getByRole("button", { name: "Clear" }).click();
  await expect(pane.locator("#sel")).toHaveText("none");

  // Taken away, it goes.
  await host.getByRole("button", { name: "Remove" }).click();
  await expect(embed).toHaveCount(0);
});
