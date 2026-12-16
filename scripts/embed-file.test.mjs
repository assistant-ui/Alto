// node --test scripts/embed-file.test.mjs (Playwright's WebKit: `pnpm exec playwright install webkit` once)
// appos.embedFile(slot, address) in the stub's shell (app-stub.mjs /__appos/shell), which shows files with appOS's own
// embeds.ts and embed-file.ts: Markdown's page shows a Slides deck by its address, in Slides, live as the deck changes,
// read-only though the person owns it (no Edit); an address the person can't open, and a file of an app that doesn't
// let its files be shown in other apps (Lightbox: no appos.embeddableFiles), show "Can't open this file" in their slots,
// and Markdown hears nothing of any of it. SHOTS=<dir> keeps screenshots of both.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { join } from "node:path";
import { webkit } from "playwright";
import { startStub } from "./app-stub.mjs";

const DECK = "https://appos.example/simon/q3.deck";
const PRIVATE = "https://appos.example/ed/private.deck";
const PHOTOS = "https://appos.example/simon/trip.lightbox";

let browser;
let slides;
let lightbox;
let markdown;
before(async () => {
  browser = await webkit.launch();
  [slides, lightbox] = await Promise.all([startStub("slides"), startStub("lightbox")]);
  // The person's own deck, and an album of theirs: what appOS's cloud would find at each address for them, as owner.
  markdown = await startStub("markdown", { files: { [DECK]: slides.url, [PHOTOS]: lightbox.url } });
});
after(async () => {
  await browser?.close();
  await markdown?.close();
  await lightbox?.close();
  await slides?.close();
});

/** Types `text` as the deck's owner, in Slides' own page. */
async function writeDeck(owner, text) {
  const box = owner.getByLabel("Deck");
  if (!(await box.isVisible())) await owner.getByRole("button", { name: "Edit" }).click();
  await box.fill(text);
}

test("a deck shown by its address renders read-only in Slides inside Markdown and stays live; a file the person can't open, or whose app doesn't allow it, is refused in its slot", async () => {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 } });
  try {
    const owner = await context.newPage();
    await owner.goto(slides.url);
    await writeDeck(owner, "# Q3 plan\n\nShip embedFile");

    const page = await context.newPage();
    await page.goto(`${markdown.url}/__appos/shell`);
    const app = page.frameLocator("iframe.app");
    await app.locator("body").waitFor();
    const md = page.frames().find((f) => f.url().startsWith(markdown.url) && !f.url().includes("/__appos/shell"));
    // Markdown's page keeps three slots and names a file for each: only an address goes from it.
    await md.waitForFunction(() => window.apposStub?.appos);
    await md.evaluate(
      ([deck, other, photos]) => {
        const slot = (top, height) => {
          const el = document.createElement("div");
          el.className = "slot";
          Object.assign(el.style, { position: "fixed", left: "24px", right: "24px", top: `${top}px`, height: `${height}px`, outline: "1px dotted #999", zIndex: "50" });
          document.body.append(el);
          return el;
        };
        window.apposStub.appos.embedFile(slot(80, 440), deck);
        window.apposStub.appos.embedFile(slot(560, 90), other);
        window.apposStub.appos.embedFile(slot(670, 90), photos);
      },
      [DECK, PRIVATE, PHOTOS],
    );

    const shown = page.frameLocator(".app-embed iframe");
    await shown.getByText("Q3 plan").first().waitFor({ timeout: 20_000 });
    // Read-only: the person owns the deck, and in its own page Slides gives them Edit; shown in Markdown, a viewer's.
    assert.equal(await owner.getByLabel("Deck").count(), 1);
    assert.equal(await shown.getByRole("button", { name: "Edit" }).count(), 0);
    assert.equal(await shown.getByLabel("Deck").count(), 0);
    // Refused in their own slots, with why; Markdown's page sees no error. Every slot keeps the size Markdown gave it:
    // a height coming back would tell it whether each file opened.
    const refused = page.locator(".app-embed-refused");
    await refused.nth(1).waitFor();
    const why = (await refused.allInnerTexts()).sort();
    assert.equal(why.length, 2);
    assert.match(why[0], /Can't open this file\s+Nothing is at this address, or it isn't shared with you\./);
    assert.match(why[1], /Can't open this file\s+This app doesn't allow its files to be shown in other apps\./);
    assert.deepEqual(await md.evaluate(() => [...document.querySelectorAll(".slot")].map((s) => s.getBoundingClientRect().height)), [440, 90, 90]);
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "embed-file-1.png") });

    // Live: the owner changes the deck, and the shown one follows.
    await writeDeck(owner, "# Q4 plan\n\nShip embedFile, live");
    await shown.getByText("Q4 plan").first().waitFor({ timeout: 20_000 });
    if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, "embed-file-2.png") });

    assert.deepEqual(await md.evaluate(() => window.apposStub.embeds), [{ address: DECK }, { address: PRIVATE }, { address: PHOTOS }]);
  } finally {
    await context.close();
  }
});
