import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { labelForId, didKeyFor } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner, type Signer } from "../../src/lib/swbn/integrity";
import { toMultikey } from "../../src/lib/swbn/keys";
import { BundleBuilder } from "wbn";
import { ACTIVE_FRAME, TODO_WBN, dropFile, iconlessBundle, openApp, originForLabel, appFrame, activeTab, appError, homeIcon, goHome, clickApp, openApps } from "./helpers";

// Signed apps against whichever sandbox the dashboard uses (the deployed one
// with VITE_APPOS_SANDBOX_ORIGIN). did:web documents are mocked by routing
// the sandbox's /__appos/did proxy; the real proxy is checked separately.

const WEB_DID = "did:web:appos-test.example.com:apps:todo";

async function newSigner(): Promise<Signer> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as unknown as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return webCryptoSigner(pair.privateKey, raw);
}

function didDocument(did: string, ...signers: Signer[]) {
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    assertionMethod: signers.map((s, i) => ({
      id: `${did}#k${i}`,
      type: "Multikey",
      controller: did,
      publicKeyMultibase: toMultikey(s.key),
    })),
  };
}

/** Serves `doc()` for the DID from the sandbox's /__appos/did proxy. */
async function mockDid(page: Page, did: string, doc: () => unknown) {
  await page.route(
    (url) => url.pathname === "/__appos/did" && url.searchParams.get("id") === did,
    (route) => route.fulfill({ json: doc(), headers: { "cache-control": "no-store" } }),
  );
}

const todoWbn = () => new Uint8Array(readFileSync(TODO_WBN));

test("an unsigned .wbn is signed on this device and runs as its did:key", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "todo.wbn", todoWbn());
  await openApp(page);
  await expect(appFrame(page).getByText("Drop a bundle into appOS")).toBeVisible();
  const source = activeTab(page);
  await expect(source).toHaveAttribute("data-publisher", "Unsigned");
  const did = /DID: (did:key:\w+)/.exec((await source.getAttribute("title"))!)![1];
  expect(await source.getAttribute("data-sandbox-origin")).toBe(originForLabel(await labelForId(did)));
});

test("a did:web app verifies through its DID document", async ({ page }) => {
  const signer = await newSigner();
  await mockDid(page, WEB_DID, () => didDocument(WEB_DID, signer));
  await page.goto("/");
  await dropFile(page, "todo.swbn", await signBundle(todoWbn(), WEB_DID, [signer]));
  await openApp(page);
  await expect(appFrame(page).getByText("Drop a bundle into appOS")).toBeVisible();
  const source = activeTab(page);
  await expect(source).toHaveAttribute("data-publisher", "by appos-test.example.com ✓");
  expect(await source.getAttribute("data-sandbox-origin")).toBe(originForLabel(await labelForId(WEB_DID)));

  await goHome(page);
  await clickApp(page, "Todo", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  const info = page.getByRole("dialog", { name: "Todo" });
  await expect(info.getByText(WEB_DID)).toBeVisible();
  await expect(info.getByText("by appos-test.example.com ✓")).toBeVisible();
});

test("an app shows, verified, when the shell reads its appos:loaded late", async ({ page }) => {
  // A shell busy at that moment (a click on Home) can read appos:loaded only after the boot page has gone to the
  // app. Chrome then gives the message no source, and the shell drops it: the frame stayed hidden until the 8 s
  // fallback and the publisher lost its ✓. Here the shell reads it 300 ms late, with no source if the boot page
  // has gone by then.
  await page.addInitScript(() => {
    if (window !== window.top) return;
    addEventListener("message", (e) => {
      if ((e.data as { type?: unknown } | null)?.type !== "appos:loaded" || !e.isTrusted) return;
      e.stopImmediatePropagation();
      let gone = false;
      [...document.querySelectorAll("iframe")]
        .find((f) => f.contentWindow === e.source)
        ?.addEventListener("load", () => (gone = true), { once: true });
      setTimeout(() => dispatchEvent(new MessageEvent("message", { data: e.data, origin: e.origin, source: gone ? null : e.source })), 300);
    });
  });
  const signer = await newSigner();
  await mockDid(page, WEB_DID, () => didDocument(WEB_DID, signer));
  await page.goto("/");
  await dropFile(page, "todo.swbn", await signBundle(todoWbn(), WEB_DID, [signer]));
  await openApp(page);
  await expect(page.locator(ACTIVE_FRAME)).toHaveClass(/loaded/, { timeout: 3000 });
  await expect(activeTab(page)).toHaveAttribute("data-publisher", "by appos-test.example.com ✓");
});

test("a parent that doesn't ask for appos:loaded:reply (no ack) gets the app without waiting for one", async ({ page }) => {
  // Sites on an @assistant-ui/appos-host version from before the reply never send one: their apps must not wait the boot page's 1 s.
  await page.goto("/dev");
  const signer = await newSigner();
  const did = didKeyFor(signer.key.raw);
  const bytes = await signBundle(todoWbn(), did, [signer]);
  const ms = await page.evaluate(
    ({ origin, bytes }) =>
      new Promise<number>((resolve) => {
        const iframe = document.createElement("iframe");
        let loads = 0;
        let loadedAt = 0;
        // The boot page's own load, then the app's.
        iframe.addEventListener("load", () => ++loads === 2 && resolve(performance.now() - loadedAt));
        addEventListener("message", (e) => {
          if (e.origin !== origin) return;
          if (e.data.type === "appos:loaded") loadedAt = performance.now();
          if (e.data.type !== "appos:ready") return;
          const buf = new Uint8Array(bytes).buffer;
          iframe.contentWindow!.postMessage({ type: "appos:load", bundle: buf, hash: "x" }, origin, [buf]);
        });
        iframe.src = `${origin}/__appos/boot.html`;
        document.body.append(iframe);
      }),
    { origin: originForLabel(await labelForId(did)), bytes: [...bytes] },
  );
  expect(ms).toBeLessThan(900);
});

test("updates of a did:web app keep its data; a co-signed key rotation is accepted", async ({ page }) => {
  const did = "did:web:appos-test.example.com:apps:rotate";
  const first = await newSigner();
  const second = await newSigner();
  let listed = [first];
  await mockDid(page, did, () => didDocument(did, ...listed));
  await page.goto("/");
  await dropFile(page, "todo.swbn", await signBundle(todoWbn(), did, [first]));
  await openApp(page);
  const frame = appFrame(page);
  await frame.getByLabel("New todo").fill("Kept across updates");
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.getByText("Kept across updates")).toBeVisible();
  await goHome(page);

  // The publisher moves to a new key; the old key co-signs the handover.
  listed = [second];
  await dropFile(page, "todo-v2.swbn", await signBundle(todoWbn(), did, [second, first]));
  await openApps(page);
  await expect(homeIcon(page, "Todo")).toHaveCount(1);
  await openApp(page);
  await expect(frame.getByText("Kept across updates")).toBeVisible();
  await expect(activeTab(page)).toHaveAttribute("title", /Keys changed since install/);
  await goHome(page);
  await clickApp(page, "Todo", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  await expect(page.getByRole("dialog").getByText(/^Keys changed/)).toBeVisible();
});

test("a new key nobody endorsed is blocked until the user replaces the app and erases its data", async ({ page }) => {
  const did = "did:web:appos-test.example.com:apps:takeover";
  const first = await newSigner();
  const stranger = await newSigner();
  let listed = [first];
  await mockDid(page, did, () => didDocument(did, ...listed));
  await page.goto("/");
  await dropFile(page, "todo.swbn", await signBundle(todoWbn(), did, [first]));
  await openApp(page);
  const frame = appFrame(page);
  await frame.getByLabel("New todo").fill("Erased by takeover");
  await frame.getByRole("button", { name: "Add" }).click();
  await expect(frame.getByText("Erased by takeover")).toBeVisible();
  await goHome(page);

  listed = [stranger];
  await dropFile(page, "todo-new.swbn", await signBundle(todoWbn(), did, [stranger]));
  await openApp(page);
  await expect(appError(page)).toHaveText(/hasn't seen/);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Replace and erase data" }).click();
  await expect(frame.getByText("Drop a bundle into appOS")).toBeVisible();
  await expect(frame.getByText("Erased by takeover")).toHaveCount(0);
  await expect(appError(page)).toHaveCount(0);
});

function versioned(version: string, text: string) {
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html" }, `<!doctype html><link rel="manifest" href="/m.json"><title>Versions</title><p>${text}</p>`);
  b.addExchange("/m.json", 200, { "content-type": "application/json" }, JSON.stringify({ name: "Versions", version }));
  b.setPrimaryURL("/");
  return b.createBundle();
}

// A drop of an older release is refused at once (replaceBundle), so the installed one keeps running; the sandbox's own
// refusal of a release older than ran on its origin is tested in tests/unit/updates.test.ts.
test("an older version of an installed app is refused at the drop, and the newer one still runs", async ({ page }) => {
  const did = "did:web:appos-test.example.com:apps:versions";
  const signer = await newSigner();
  await mockDid(page, did, () => didDocument(did, signer));
  await page.goto("/");
  await dropFile(page, "v2.swbn", await signBundle(versioned("2.0", "version two"), did, [signer]));
  await openApp(page, "Versions");
  await expect(appFrame(page).getByText("version two")).toBeVisible();
  await goHome(page);
  await dropFile(page, "v1.swbn", await signBundle(versioned("1.9.9", "version one"), did, [signer]));
  await expect(page.getByRole("status")).toHaveText(/Versions 1\.9\.9, older than 2\.0, which is installed\. Downgrades are refused/);
  await openApp(page, "Versions");
  await expect(appFrame(page).getByText("version two")).toBeVisible();
});

test("the shell refuses a tampered bundle at install", async ({ page }) => {
  const signer = await newSigner();
  const signed = await signBundle(todoWbn(), WEB_DID, [signer]);
  signed[signed.length - 40] ^= 1;
  await page.goto("/");
  await dropFile(page, "todo.swbn", signed);
  await expect(page.getByRole("status")).toHaveText(/does not match its contents/);
});

// The shell checks who signed a bundle as its sandbox does (src/lib/apps.ts verifySigned), so it never installs one the
// sandbox would refuse to run; the sandbox's own refusal is below ("the sandbox refuses what a malicious shell posts").
test("the shell refuses a did:web app signed by a key its document doesn't list, at install", async ({ page }) => {
  const listed = await newSigner();
  const other = await newSigner();
  const did = "did:web:appos-test.example.com:apps:wrongkey";
  await mockDid(page, did, () => didDocument(did, listed));
  await page.goto("/");
  await dropFile(page, "x.swbn", await signBundle(iconlessBundle("Wrong key"), did, [other]));
  await expect(page.getByRole("status")).toHaveText(/does not list the key that signed this bundle/);
  await openApps(page);
  await expect(homeIcon(page, "Wrong key")).toHaveCount(0);
  // Signed by the key it lists, it installs and runs.
  await dropFile(page, "x.swbn", await signBundle(iconlessBundle("Wrong key"), did, [listed]));
  await clickApp(page, "Wrong key");
  await expect(appFrame(page).getByRole("button", { name: "Add" })).toBeVisible();
});

// A "malicious shell": an allowed parent page that skips every check in the
// dashboard and posts bundles straight to the sandbox's boot page.
test.describe("the sandbox refuses what a malicious shell posts", () => {
  async function post(page: Page, label: string, bundle: Uint8Array) {
    return page.evaluate(
      async ({ origin, bytes }) => {
        const iframe = document.createElement("iframe");
        iframe.src = `${origin}/__appos/boot.html`;
        document.body.append(iframe);
        const messages: { type: string; message?: string }[] = [];
        return new Promise<{ type: string; message?: string }[]>((resolve) => {
          const done = () => {
            window.removeEventListener("message", onMessage);
            resolve(messages);
          };
          const onMessage = (e: MessageEvent) => {
            if (e.origin !== origin) return;
            messages.push(e.data);
            if (e.data.type === "appos:ready") {
              const buf = new Uint8Array(bytes).buffer;
              iframe.contentWindow!.postMessage({ type: "appos:load", bundle: buf, hash: "x" }, origin, [buf]);
            }
            if (e.data.type === "appos:error" || e.data.type === "appos:loaded") done();
          };
          window.addEventListener("message", onMessage);
          setTimeout(done, 15_000);
        });
      },
      { origin: originForLabel(label), bytes: [...bundle] },
    );
  }

  /** The origin's service worker serves nothing: its "no app here" page answers. */
  async function expectEmpty(page: Page, label: string) {
    const answer = await page.evaluate(async (origin) => {
      const iframe = document.createElement("iframe");
      iframe.src = `${origin}/`;
      document.body.append(iframe);
      return new Promise<string>((resolve) => {
        window.addEventListener("message", (e) => {
          if (e.origin === origin) resolve(e.data.type);
        });
        setTimeout(() => resolve("timeout"), 10_000);
      });
    }, originForLabel(label));
    expect(answer).toBe("appos:empty");
  }

  test.beforeEach(async ({ page }) => {
    await page.goto("/dev");
  });

  test("an unsigned bundle", async ({ page }) => {
    const label = await labelForId(didKeyFor((await newSigner()).key.raw));
    const got = await post(page, label, todoWbn());
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/not signed/) });
    expect(got.some((m) => m.type === "appos:loaded")).toBe(false);
    await expectEmpty(page, label);
  });

  test("a bundle signed for another origin (mismatched DID)", async ({ page }) => {
    const signer = await newSigner();
    const victim = await labelForId(didKeyFor((await newSigner()).key.raw));
    const got = await post(page, victim, await signBundle(todoWbn(), didKeyFor(signer.key.raw), [signer]));
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/does not run on this origin/) });
  });

  test("a did:key bundle signed by a different key", async ({ page }) => {
    const owner = await newSigner();
    const attacker = await newSigner();
    const did = didKeyFor(owner.key.raw);
    const got = await post(page, await labelForId(did), await signBundle(todoWbn(), did, [attacker]));
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/not signed by the key/) });
  });

  test("a tampered bundle", async ({ page }) => {
    const signer = await newSigner();
    const did = didKeyFor(signer.key.raw);
    const bytes = await signBundle(todoWbn(), did, [signer]);
    bytes[bytes.length - 40] ^= 1;
    const got = await post(page, await labelForId(did), bytes);
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/does not match its contents/) });
  });

  test("a did:web bundle signed by a key the document doesn't list", async ({ page }) => {
    const listed = await newSigner();
    const attacker = await newSigner();
    const did = "did:web:appos-test.example.com:apps:victim";
    await mockDid(page, did, () => didDocument(did, listed));
    const got = await post(page, await labelForId(did), await signBundle(todoWbn(), did, [attacker]));
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/does not list the key/) });
  });

  test("a bundle whose manifest declares another DID", async ({ page }) => {
    const signer = await newSigner();
    const did = didKeyFor(signer.key.raw);
    const b = new BundleBuilder("b2");
    b.addExchange("/", 200, { "content-type": "text/html" }, '<link rel="manifest" href="/m.json"><title>M</title>');
    b.addExchange("/m.json", 200, { "content-type": "application/json" }, JSON.stringify({ appos: { did: WEB_DID } }));
    b.setPrimaryURL("/");
    const got = await post(page, await labelForId(did), await signBundle(b.createBundle(), did, [signer]));
    expect(got.at(-1)).toMatchObject({ type: "appos:error", message: expect.stringMatching(/manifest says it is/) });
  });

  test("a valid bundle still loads (control)", async ({ page }) => {
    const signer = await newSigner();
    const did = didKeyFor(signer.key.raw);
    const got = await post(page, await labelForId(did), await signBundle(todoWbn(), did, [signer]));
    expect(got.at(-1)).toMatchObject({ type: "appos:loaded" });
  });
});

test("the sandbox's /__appos/did proxy refuses what it should", async ({ request }) => {
  const base = originForLabel("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  const did = (id: string) => request.get(`${base}/__appos/did?id=${encodeURIComponent(id)}`);
  expect((await did("did:web:localhost")).status()).toBe(400);
  expect((await did("did:web:1.2.3.4")).status()).toBe(400);
  expect((await did("did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp")).status()).toBe(400);
  // A real host with no DID document.
  const missing = await did("did:web:example.com");
  expect([404, 502]).toContain(missing.status());
});

// The real demo app, verified live through the deployed sandbox's
// /__appos/did proxy against https://simonfarshid.com/apps/notes/did.json.
test("live: the demo did:web app verifies with no mocks", async ({ page }) => {
  test.skip(!process.env.VITE_APPOS_SANDBOX_ORIGIN, "needs the deployed sandbox");
  const swbn = new Uint8Array(readFileSync(new URL("../fixtures/notes.swbn", import.meta.url)));
  await page.goto("/");
  await dropFile(page, "notes.swbn", swbn);
  await openApps(page);
  const icon = page.locator(".apps-sheet .app-icon").first();
  await expect(icon).toBeVisible();
  await icon.click();
  const source = activeTab(page);
  await expect(source).toHaveAttribute("data-publisher", "by simonfarshid.com ✓", { timeout: 20_000 });
  expect(await source.getAttribute("data-sandbox-origin")).toBe(
    originForLabel(await labelForId("did:web:simonfarshid.com:apps:notes")),
  );
  await expect(appError(page)).toHaveCount(0);
});

test("Download saves the verified .swbn; a fresh profile installs it as the same DID and origin", async ({ page, browser }) => {
  await page.goto("/");
  await dropFile(page, "todo.wbn", todoWbn());
  await openApp(page);
  await expect(appFrame(page).getByText("Drop a bundle into appOS")).toBeVisible();
  const origin = await activeTab(page).getAttribute("data-sandbox-origin");
  const did = /DID: (did:key:\w+)/.exec((await activeTab(page).getAttribute("title"))!)![1];
  await goHome(page);

  await clickApp(page, "Todo", { button: "right" });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("Todo-0.0.1.swbn");
  const bytes = new Uint8Array(readFileSync((await download.path())!));
  const { parseSignedBundle } = await import("../../src/lib/swbn/integrity");
  expect(parseSignedBundle(bytes).webBundleId).toBe(did);

  // App info has the same button.
  await clickApp(page, "Todo", { button: "right" });
  await page.getByRole("menuitem", { name: "App info" }).click();
  const [again] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByRole("button", { name: "Download" }).click(),
  ]);
  expect(new Uint8Array(readFileSync((await again.path())!))).toEqual(bytes);

  // A friend's browser: a new profile with nothing installed.
  const friend = await browser.newContext();
  const other = await friend.newPage();
  await other.goto("/");
  await dropFile(other, "Todo-0.0.1.swbn", bytes);
  await openApp(other);
  await expect(appFrame(other).getByText("Drop a bundle into appOS")).toBeVisible();
  await expect(activeTab(other)).toHaveAttribute("data-publisher", "Unverified publisher");
  await expect(activeTab(other)).toHaveAttribute("data-sandbox-origin", origin!);
  expect((await activeTab(other).getAttribute("title"))!).toContain(`DID: ${did}`);
  await expect(appError(other)).toHaveCount(0);
  await friend.close();
});
