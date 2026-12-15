// node --test apps/mail/test/kept.test.mjs (Playwright's WebKit: `pnpm exec playwright install webkit` once)
// What Mail's page keeps on this device (src/kept.ts) is for the file it showed. Mail's origin is the same for every file
// and every person on one browser, so another file's page (someone else's, after a sign-out) never reads it, and what an
// older Mail kept under bare keys is dropped, never shown. Mail runs on scripts/app-stub.mjs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { webkit } from "playwright";
import { startStub } from "../../../scripts/app-stub.mjs";

const A = "Mail:home:u1";
const B = "Mail:home:u2";
const SHOWN = [
  ["status", { source: "google", accounts: [{ account: "a@example.com" }] }],
  ["folders", [{ id: "INBOX", name: "Inbox" }]],
  ["list:in:inbox", { at: 1, messages: [{ id: "m1", subject: "A's mail" }] }],
  ["message:m1", { at: 1, message: { id: "m1", subject: "A's mail", text: "for A only" } }],
];

let browser;
let stub;
before(async () => ([browser, stub] = await Promise.all([webkit.launch(), startStub("mail")])));
after(async () => {
  await browser?.close();
  await stub?.close();
});

/** Runs `fn` with a fresh browser context (no frame storage yet), then closes it. */
async function inBrowser(fn) {
  const context = await browser.newContext();
  try {
    return await fn(context);
  } finally {
    await context.close();
  }
}

/** A tab on Mail's origin. `boot: false` holds Mail's own page back, so only the test opens its IndexedDB. */
async function tab(context, { boot = true } = {}) {
  const page = await context.newPage();
  if (!boot) await page.route(/\/src\/main\.tsx/, (r) => r.fulfill({ contentType: "text/javascript", body: "" }));
  await page.goto(stub.url);
  return page;
}

/** kept.ts's `name`(...args), in `page`. */
const kept = (page, name, ...args) => page.evaluate(([name, args]) => import("/src/kept.ts").then((m) => m[name](...args)), [name, args]);

/** Every key in Mail's IndexedDB store, as it is stored ([] before there is one). */
const storedKeys = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("mail");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("kept")) return db.close(), resolve([]);
          const r = db.transaction("kept").objectStore("kept").getAllKeys();
          r.onsuccess = () => (db.close(), resolve(r.result));
          r.onerror = () => reject(r.error);
        };
      }),
  );

/** `check`'s first truthy answer, asked again until it gives one or `ms` pass. */
async function until(check, ms = 10_000) {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    const answer = await check();
    if (answer) return answer;
  }
  assert.fail(`nothing after ${ms} ms`);
}

test("another file's page never reads what a file's page kept; that file's own still does", async () => {
  await inBrowser(async (context) => {
    const a = await tab(context, { boot: false });
    for (const [key, value] of SHOWN) await kept(a, "keptPut", A, key, value);
    await a.close();

    const b = await tab(context, { boot: false });
    for (const [key] of SHOWN) assert.equal(await kept(b, "keptGet", B, key), undefined, `file B's page read file A's "${key}"`);
    await b.close();

    const again = await tab(context, { boot: false });
    for (const [key, value] of SHOWN) assert.deepEqual(await kept(again, "keptGet", A, key), value, `file A's page lost its "${key}"`);
  });
});

test("Mail's own page keeps what it showed under its file, and another file's page reads none of it", async () => {
  await inBrowser(async (context) => {
    // The stub opens the page on its LiveWorker, "stub" (scripts/app-stub-client.ts); Mail keeps the status it shows.
    const page = await tab(context);
    const keys = await until(async () => {
      const keys = await storedKeys(page);
      return keys.length > 0 && keys;
    });
    for (const key of keys) assert.ok(Array.isArray(key) && key[0] === "stub", `Mail kept ${JSON.stringify(key)} for no file: every file's page reads it`);
    assert.ok(await kept(page, "keptGet", "stub", "status"));
    assert.equal(await kept(page, "keptGet", B, "status"), undefined);
  });
});

test("what an older Mail kept under bare keys, for whichever file was open, is dropped and never shown", async () => {
  await inBrowser(async (context) => {
    const old = await tab(context, { boot: false });
    await old.evaluate(
      (shown) =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open("mail", 1);
          open.onupgradeneeded = () => open.result.createObjectStore("kept");
          open.onsuccess = () => {
            const t = open.result.transaction("kept", "readwrite");
            for (const [key, value] of shown) t.objectStore("kept").put({ at: Date.now(), value }, key);
            t.oncomplete = () => (open.result.close(), resolve());
            t.onerror = () => reject(t.error);
          };
        }),
      SHOWN,
    );
    await old.close();

    const page = await tab(context, { boot: false });
    for (const [key] of SHOWN) for (const file of [A, B]) assert.equal(await kept(page, "keptGet", file, key), undefined, `the old "${key}" showed for ${file}`);
    assert.deepEqual(await storedKeys(page), []);
  });
});
