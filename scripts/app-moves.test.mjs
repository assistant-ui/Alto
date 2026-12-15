// node --test scripts/app-moves.test.mjs (Playwright's WebKit: `pnpm exec playwright install webkit` once)
// An app's frame storage is only a cache: Safari and the iPhone app wipe a cross-site frame's IndexedDB and
// localStorage at every quit. Each app here keeps its data in its file's LiveWorker, and what an older build kept in
// the frame moves into the file when the file opens signed in (the shell has moved it to a host). For each: data kept the old way
// moves in and leaves the frame, and is still there after a quit (a new browser context: the frame's storage gone).
// The apps run on scripts/app-stub.mjs: ?local=<id> opens a file made on this device, ?signedout keeps it there.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { webkit } from "playwright";
import { startStub } from "./app-stub.mjs";

let browser;
before(async () => (browser = await webkit.launch()));
after(() => browser?.close());

/** Runs `fn` with a page in a fresh context (a browser just started: no frame storage), then closes it. */
async function inBrowser(fn) {
  const context = await browser.newContext();
  try {
    return await fn(await context.newPage());
  } finally {
    await context.close();
  }
}

/** One record of an object store in the page's IndexedDB: `put` writes `value` (null deletes), else reads `key`. */
const idb = (page, db, store, keyPath, key, value) =>
  page.evaluate(
    ([db, store, keyPath, key, value]) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open(db, 1);
        open.onupgradeneeded = () => open.result.createObjectStore(store, { keyPath });
        open.onsuccess = () => {
          const t = open.result.transaction(store, value === undefined ? "readonly" : "readwrite");
          const s = t.objectStore(store);
          const r = value === undefined ? s.get(key) : value === null ? s.delete(key) : s.put(value);
          t.oncomplete = () => resolve(value === undefined ? (r.result ?? null) : true);
          t.onerror = () => reject(t.error);
        };
      }),
    [db, store, keyPath, key, value],
  );

const rpc = (page, method, ...args) =>
  page.evaluate(
    ([method, args]) => fetch("/__appos/actor/stub/_rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method, args }) }).then((r) => r.json()),
    [method, args],
  );

test("Markdown: a document kept on this device moves into its file and survives a quit", async () => {
  const { url, close } = await startStub("markdown");
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=m1&signedout`);
      await page.locator("textarea").fill("# Old doc\n\nwritten before the move");
      await page.waitForTimeout(1000);
      assert.equal((await idb(page, "markdown", "docs", "id", "m1"))?.text, "# Old doc\n\nwritten before the move");
      await page.goto(`${url}/?local=m1`);
      await page.locator("article").waitFor();
      assert.match(await page.locator("article").innerText(), /written before the move/);
      await page.waitForTimeout(300);
      assert.equal(await idb(page, "markdown", "docs", "id", "m1"), null);
    });
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=m1`);
      await page.locator("article").waitFor();
      assert.match(await page.locator("article").innerText(), /written before the move/);
    });
  } finally {
    await close();
  }
});

/** A Frame node, as the editor makes them. */
const frameNode = (id, parentId, type, name) => ({
  id, parentId, index: "a0", name, x: 40, y: 40, width: 200, height: 120, rotation: 0, opacity: 1, visible: true, locked: false,
  type, fills: [{ color: "#ffffff", opacity: 1 }], strokes: [], cornerRadius: 0,
  ...(type === "frame" ? { layoutDirection: "none", layoutGap: 8, layoutPadding: 8, clipsContent: true } : {}),
});

test("Frame: a design kept on this device moves into its file, and a move cut short finishes", async () => {
  const { url, storage, close } = await startStub("frame");
  try {
    const [a, b] = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"];
    const doc = { version: 1, nodes: { [b]: frameNode(b, a, "rect", "Moved rect"), [a]: frameNode(a, null, "frame", "Moved frame") }, viewport: { x: 10, y: 20, zoom: 1 } };
    // A move cut short: the file has the frame already, not the rect.
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, json TEXT NOT NULL)`);
    storage.sql.exec(`INSERT INTO nodes (id, json) VALUES (?, ?)`, a, JSON.stringify(doc.nodes[a]));
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=f1&signedout`);
      await idb(page, "frame", "docs", "id", "f1", { id: "f1", json: JSON.stringify(doc) });
      await page.goto(`${url}/?local=f1`);
      await page.getByText("Moved rect").first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      assert.equal(await idb(page, "frame", "docs", "id", "f1"), null);
    });
    assert.deepEqual(storage.sql.exec(`SELECT id FROM nodes ORDER BY id`).toArray().map((r) => r.id), [a, b]);
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=f1`);
      await page.getByText("Moved rect").first().waitFor({ timeout: 15000 });
    });
  } finally {
    await close();
  }
});

test("Brain Dump: dumps kept in the browser move into the person's file; one too long stays", async () => {
  const { url, close } = await startStub("braindump");
  const dump = (text, title) => JSON.stringify({ text, outputs: [{ id: 1, kind: "bullets", title, items: ["one"], at: 1 }] });
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=b1&signedout`);
      await page.evaluate(([a, b]) => (localStorage.setItem("braindump:b1", a), localStorage.setItem("braindump", b)), [dump("file dump", "From the file"), dump("no-file dump", "From no file")]);
      await page.goto(`${url}/?local=b1`);
      await page.getByText("From no file").first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      assert.equal(await page.locator("textarea").first().inputValue(), "file dump\n\nno-file dump");
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem("braindump:b1"), localStorage.getItem("braindump")]), [null, null]);
      // Opened again (a move cut short, run again): nothing is added twice.
      await page.evaluate((a) => localStorage.setItem("braindump:b1", a), dump("file dump", "From the file"));
      await page.reload();
      await page.getByText("From no file").first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(500);
      assert.equal(await page.locator("textarea").first().inputValue(), "file dump\n\nno-file dump");
      // Too long for the file: it stays, and says so.
      await page.evaluate((t) => localStorage.setItem("braindump", JSON.stringify({ text: t, outputs: [] })), "x".repeat(100_001));
      await page.reload();
      await page.getByText("doesn't fit in this file").waitFor({ timeout: 15000 });
      assert.ok((await page.evaluate(() => localStorage.getItem("braindump")))?.length > 100_000);
    });
    await inBrowser(async (page) => {
      await page.goto(`${url}/`);
      await page.getByText("From no file").first().waitFor({ timeout: 15000 });
      assert.equal(await page.locator("textarea").first().inputValue(), "file dump\n\nno-file dump");
    });
  } finally {
    await close();
  }
});

const summary = (n) => ({ key: `o/r#${n}@abc`, ref: `o/r#${n}`, title: `PR ${n}`, url: `https://github.com/o/r/pull/${n}`, headSha: "abc", markdown: `# Summary ${n}\n\nbody`, at: n, read: n });

test("PR Summaries: summaries and the token move into the person's own file, the token sealed", async () => {
  const { url, storage, close } = await startStub("prsummary");
  const keep = (page) => page.evaluate((list) => (localStorage.setItem("prsummary:summaries", list), localStorage.setItem("prsummary:github-token", "ghp_test_token_123")), JSON.stringify([summary(2), summary(1)]));
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?signedout&local=p1`);
      await keep(page);
      // A file someone shared with the person takes nothing from this browser.
      await page.goto(`${url}/?role=editor`);
      await page.waitForTimeout(1500);
      assert.deepEqual((await rpc(page, "list")).result, []);
      assert.ok(await page.evaluate(() => localStorage.getItem("prsummary:summaries")));
      await page.goto(`${url}/?local=p1`);
      await page.getByText("Summary 2").waitFor({ timeout: 15000 });
      assert.deepEqual(await page.getByText(/^Summary \d$/).allInnerTexts(), ["Summary 2", "Summary 1"]);
      assert.deepEqual(await page.evaluate(() => [localStorage.getItem("prsummary:summaries"), localStorage.getItem("prsummary:github-token")]), [null, null]);
    });
    await inBrowser(async (page) => {
      await page.goto(`${url}/`);
      await page.getByText("Summary 2").waitFor({ timeout: 15000 });
      assert.equal((await rpc(page, "token")).result, "ghp_test_token_123");
    });
    const sealed = storage.kv.get("token");
    assert.match(sealed, /^v1\./);
    assert.ok(!sealed.includes("ghp_test_token_123"));
  } finally {
    await close();
  }
});

test("Riff: a recording kept on this device moves into its file", async () => {
  const { url, close } = await startStub("riff");
  const state = { subjectsText: '{"subjects":[],"timeline":[]}', transcript: [{ id: "s1", speaker: 0, text: "Words from before the move", start: 0, end: 1000 }], partial: null, runs: [], processed: 1, updaterModel: "claude-haiku-5-5", failing: null };
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=r1&signedout`);
      // Long, in a script of 2 to 4 bytes a character, with quotes: over the 1 MB a request carries.
      for (let i = 1; i <= 1500; i++) state.transcript.push({ id: `s${i + 1}`, speaker: 0, text: `«سلام دنیا» 你好 🎙️ "${i}" `.repeat(40), start: i * 1000, end: i * 1000 + 999 });
      state.processed = state.transcript.length;
      await idb(page, "riff", "recordings", "id", "r1", { id: "r1", createdAt: 1, state });
      await page.evaluate(() => localStorage.setItem("riff.vocabulary", JSON.stringify(["Riff", "appOS"])));
      await page.goto(`${url}/?local=r1`);
      await page.waitForTimeout(2000);
      assert.equal(await idb(page, "riff", "recordings", "id", "r1"), null);
    });
    await inBrowser(async (page) => {
      await page.goto(`${url}/`);
      await page.waitForTimeout(1500);
      const head = (await rpc(page, "read")).result;
      assert.equal(head.lines, 1501);
      // Read back in pages, as the page does: every line whole.
      const parts = [];
      for (let after = null, more = true; more; ) {
        const page_ = (await rpc(page, "page", head.rev, after)).result;
        parts.push(...page_.parts);
        more = page_.more;
        after = page_.parts.at(-1).slice(0, 2);
      }
      const lines = new Map();
      for (const [key, part, text] of parts) if (key.startsWith("line:")) lines.set(key, (lines.get(key) ?? "") + text);
      assert.equal(lines.size, 1501);
      assert.equal(JSON.parse(lines.get("line:0")).text, "Words from before the move");
      assert.equal(JSON.parse(lines.get("line:1500")).text, state.transcript[1500].text);
      assert.deepEqual((await rpc(page, "vocabulary")).result, ["Riff", "appOS"]);
    });
  } finally {
    await close();
  }
});

test("CodeStorage: a repository kept on this device moves into its file, in place", async () => {
  const { url, close } = await startStub("codestorage");
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=c1&signedout`);
      await page.waitForTimeout(1500);
      // A v1 repository with one commit, kept the old way in this frame's IndexedDB.
      const oid = await page.evaluate(async () => {
        const store = await import("/src/store.ts");
        const { Repo } = await import("/src/git.ts");
        const fs = await store.openFs("c1");
        const repo = await Repo.open(fs);
        const oid = await repo.commit({ branch: "main", message: "Kept here", author: { name: "A", email: "a@example.com" }, changes: new Map([["README.md", new TextEncoder().encode("# hi\n")]]) });
        await fs.flush();
        await store.putMeta({ id: "c1", name: "Kept repo", moveAsked: Date.now() });
        return oid;
      });
      await page.goto(`${url}/?local=c1`);
      await page.getByText("Moved Kept repo to the server").waitFor({ timeout: 20000 });
      const refs = await page.evaluate(() => fetch("/__appos/actor/stub/api/refs").then((r) => r.json()));
      assert.equal(refs.branches?.main, oid, JSON.stringify(refs));
      assert.equal(await page.evaluate(async () => (await import("/src/store.ts")).hasRepo("c1")), false);
    });
    await inBrowser(async (page) => {
      await page.goto(`${url}/`);
      await page.getByText("README.md").first().waitFor({ timeout: 20000 });
    });
  } finally {
    await close();
  }
});

test("CodeStorage: a file an older build already moved elsewhere says so and takes nothing in", async () => {
  const { url, close } = await startStub("codestorage");
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=c2&signedout`);
      await page.waitForTimeout(1500);
      await page.evaluate(async () => (await import("/src/store.ts")).putMeta({ id: "c2", name: "Gone repo", movedTo: "c9" }));
      await page.goto(`${url}/?local=c2`);
      await page.getByText("Gone repo moved to the server").waitFor({ timeout: 20000 });
      const refs = await page.evaluate(() => fetch("/__appos/actor/stub/api/refs").then((r) => r.json()));
      assert.deepEqual(Object.keys(refs.branches ?? {}), [], JSON.stringify(refs));
      assert.equal((await page.evaluate(async () => (await import("/src/store.ts")).getMeta("c2")))?.movedTo, "c9");
    });
  } finally {
    await close();
  }
});

test("Riff: a recording saved in the first build's parts opens whole, as items", async () => {
  const { url, storage, close } = await startStub("riff");
  const state = { subjectsText: '{"subjects":[],"timeline":[]}', transcript: [{ id: "s1", speaker: 0, text: "Saved in parts «سلام» 🎙️", start: 0, end: 1000 }, { id: "s2", speaker: 0, text: "Second line", start: 1000, end: 2000 }], partial: null, runs: [], processed: 2, updaterModel: "claude-haiku-5-5", failing: null };
  const text = JSON.stringify(state);
  storage.sql.exec(`CREATE TABLE parts (version TEXT NOT NULL, i INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (version, i))`);
  storage.sql.exec(`INSERT INTO parts VALUES ('v1', 0, ?), ('v1', 1, ?)`, text.slice(0, 40), text.slice(40));
  storage.kv.put("current", { version: "v1", parts: 2 });
  storage.kv.put("rev", 3);
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/`);
      const head = (await rpc(page, "read")).result;
      assert.equal(head.lines, 2);
      const { parts } = (await rpc(page, "page", head.rev, null)).result;
      const line = (key) => JSON.parse(parts.filter(([k]) => k === key).map(([, , t]) => t).join(""));
      assert.equal(line("line:0").text, "Saved in parts «سلام» 🎙️");
      assert.equal(line("line:1").text, "Second line");
      assert.equal(storage.kv.get("current"), undefined);
    });
  } finally {
    await close();
  }
});

test("Riff: a parts upgrade that fails keeps the old state and runs again", async () => {
  const { url, storage, close } = await startStub("riff");
  const state = { subjectsText: '{"subjects":[],"timeline":[]}', transcript: [{ id: "s1", speaker: 0, text: "Kept through a failed upgrade", start: 0, end: 1000 }], partial: null, runs: [], processed: 1, updaterModel: "claude-haiku-5-5", failing: null };
  storage.sql.exec(`CREATE TABLE parts (version TEXT NOT NULL, i INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (version, i))`);
  storage.sql.exec(`INSERT INTO parts VALUES ('v1', 0, ?)`, JSON.stringify(state));
  storage.kv.put("current", { version: "v1", parts: 1 });
  storage.kv.put("rev", 2);
  // The first write of an item fails, as a full disk or a reset would.
  const exec = storage.sql.exec;
  let fail = true;
  storage.sql.exec = (query, ...bindings) => {
    if (fail && query.startsWith("INSERT OR REPLACE INTO items")) {
      fail = false;
      throw new Error("disk full");
    }
    return exec.call(storage.sql, query, ...bindings);
  };
  try {
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=r1&signedout`);
      const failed = await rpc(page, "read");
      assert.ok(!failed.result, JSON.stringify(failed));
      assert.deepEqual(storage.kv.get("current"), { version: "v1", parts: 1 });
      assert.equal(exec.call(storage.sql, `SELECT COUNT(*) AS c FROM parts`).toArray()[0].c, 1);
      // No items left half-written (the transaction that made the table rolled back with it).
      const items = exec.call(storage.sql, `SELECT name FROM sqlite_master WHERE name = 'items'`).toArray().length ? exec.call(storage.sql, `SELECT COUNT(*) AS c FROM items`).toArray()[0].c : 0;
      assert.equal(items, 0);
      const head = (await rpc(page, "read")).result;
      assert.equal(head.lines, 1);
      const { parts } = (await rpc(page, "page", head.rev, null)).result;
      assert.equal(JSON.parse(parts.find(([k]) => k === "line:0")[2]).text, "Kept through a failed upgrade");
      assert.equal(storage.kv.get("current"), undefined);
    });
  } finally {
    await close();
  }
});

/** A Draw stroke, as the page sends them. */
const stroke = (id) => ({ id, color: "#111111", size: 0.009, points: [0.1, 0.1, 0.4, 0.3] });
const strokeIds = (storage) => storage.sql.exec(`SELECT id FROM strokes ORDER BY seq`).toArray().map((r) => r.id);
/** Whether Draw's canvas shows any ink. */
const inked = (page) => page.evaluate(() => {
  const c = document.querySelector("canvas");
  return !!c && c.width > 0 && c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v > 0);
});

test("Draw: the board kept for a file on this device moves into the file's board", async () => {
  const { url, storage, kept, close } = await startStub("draw");
  try {
    // The board Draw made for the file before the shell moved it: its id in localStorage, two strokes in it.
    for (const id of ["old-1", "old-2"]) kept().sql.exec(`INSERT INTO strokes (id, by, stroke) VALUES (?, ?, ?)`, id, "simon", JSON.stringify(stroke(id)));
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=d1&signedout`);
      await page.evaluate(() => localStorage.setItem("draw:board", "kept"));
      await page.goto(`${url}/?local=d1`);
      await page.waitForFunction(() => localStorage.getItem("draw:board") === null);
      assert.deepEqual(strokeIds(storage), ["old-1", "old-2"]);
      // The page shows them without a reload: they went in through the board's own state.
      await page.waitForTimeout(300);
      assert.equal(await inked(page), true);
      // The kept board is as it was.
      assert.deepEqual(strokeIds(kept()), ["old-1", "old-2"]);
    });
    // After a quit (the frame's storage gone) the file still has the drawing.
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=d1`);
      await page.locator("canvas").waitFor();
      await page.waitForTimeout(500);
      assert.equal(await inked(page), true);
    });
  } finally {
    await close();
  }
});

test("Draw: a file drawn on since keeps its own board, and the kept one stays", async () => {
  const { url, storage, kept, close } = await startStub("draw");
  try {
    kept().sql.exec(`INSERT INTO strokes (id, by, stroke) VALUES (?, ?, ?)`, "old-1", "simon", JSON.stringify(stroke("old-1")));
    storage.sql.exec(`INSERT INTO strokes (id, by, stroke) VALUES (?, ?, ?)`, "new-1", "simon", JSON.stringify(stroke("new-1")));
    await inBrowser(async (page) => {
      await page.goto(`${url}/?local=d2&signedout`);
      await page.evaluate(() => localStorage.setItem("draw:board", "kept"));
      await page.goto(`${url}/?local=d2`);
      await page.locator("canvas").waitFor();
      await page.waitForTimeout(1000);
      assert.deepEqual(strokeIds(storage), ["new-1"]);
      assert.equal(await page.evaluate(() => localStorage.getItem("draw:board")), "kept");
    });
  } finally {
    await close();
  }
});
