// node --test workers/cloud/fork-copy.test.ts
// A file's fork copies its database through the copier (fork-copy.ts), here in workerd itself (Miniflare, wrangler's
// own copy), on real Durable Object facets: one file's facet is seeded by an app, stopped, and copied into another's.
// Everything the app made arrives (rows, blobs, rowids, AUTOINCREMENT counters, indexes, triggers, views, full-text
// tables, KV entries); the vault (_appos_oauth, the file's sign-ins) never does.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { after, before, test } from "node:test";
import { build } from "esbuild-wasm";

const APP = String.raw`
import { DurableObject } from "cloudflare:workers";
export class App extends DurableObject {
  seed() {
    const sql = this.ctx.storage.sql;
    sql.exec("CREATE TABLE folders (id INTEGER PRIMARY KEY, parent INTEGER REFERENCES folders(id), name TEXT NOT NULL)");
    sql.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY AUTOINCREMENT, folder INTEGER REFERENCES folders(id), text TEXT, data BLOB, words INTEGER GENERATED ALWAYS AS (length(text)) VIRTUAL)");
    sql.exec("CREATE TABLE tags (note INTEGER, tag TEXT, PRIMARY KEY (note, tag)) WITHOUT ROWID");
    sql.exec("CREATE TABLE log (line TEXT)");
    sql.exec("CREATE INDEX notes_folder ON notes (folder)");
    sql.exec("CREATE TRIGGER notes_log AFTER INSERT ON notes BEGIN INSERT INTO log (line) VALUES ('added ' || new.id); END");
    sql.exec("CREATE VIEW titles AS SELECT id, substr(text, 1, 5) AS title FROM notes");
    sql.exec("CREATE VIRTUAL TABLE search USING fts5(body)");
    // The vault: the host's own table for the file's sign-ins (runtime.ts).
    sql.exec("CREATE TABLE _appos_oauth (name TEXT PRIMARY KEY, value TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("INSERT INTO _appos_oauth VALUES ('tokens:google', 'sealed-refresh-token', 1)");
    // A folder that names a later one as its parent: rows can't simply go in order.
    sql.exec("PRAGMA foreign_keys = OFF");
    sql.exec("INSERT INTO folders VALUES (1, 2, 'child'), (2, NULL, 'root')");
    sql.exec("PRAGMA foreign_keys = ON");
    for (let i = 1; i <= 7000; i++) sql.exec("INSERT INTO notes (folder, text, data) VALUES (?, ?, ?)", 1 + (i % 2), "note " + i, i % 1000 === 0 ? new Uint8Array(300000).fill(i % 251) : null);
    sql.exec("DELETE FROM notes WHERE id > 6990");
    sql.exec("INSERT INTO tags VALUES (1, 'a'), (1, 'b'), (2, 'a')");
    sql.exec("INSERT INTO search (rowid, body) VALUES (5, 'the quick brown fox'), (9, 'lazy dogs')");
    this.ctx.storage.kv.put("settings", { theme: "dark", n: [1, 2, 3] });
    for (let i = 0; i < 300; i++) this.ctx.storage.kv.put("k" + String(i).padStart(3, "0"), i);
    return this.read();
  }
  read() {
    const sql = this.ctx.storage.sql;
    const all = (query) => sql.exec(query).toArray();
    const big = all("SELECT id, data FROM notes WHERE data IS NOT NULL ORDER BY id").map((r) => [r.id, r.data.byteLength, new Uint8Array(r.data)[7]]);
    return {
      schema: all("SELECT type, name, sql FROM sqlite_master WHERE name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND tbl_name != '_appos_oauth' ORDER BY name"),
      folders: all("SELECT * FROM folders ORDER BY id"),
      notes: all("SELECT count(*) AS n, sum(id) AS ids, sum(words) AS words, max(rowid) AS last FROM notes")[0],
      big,
      tags: all("SELECT * FROM tags ORDER BY note, tag"),
      log: all("SELECT count(*) AS n FROM log")[0].n,
      titles: all("SELECT * FROM titles WHERE id = 3"),
      search: all("SELECT rowid FROM search WHERE search MATCH 'fox'"),
      sequence: all("SELECT seq FROM sqlite_sequence WHERE name = 'notes'")[0]?.seq,
      kv: [...this.ctx.storage.kv.list()].length,
      settings: this.ctx.storage.kv.get("settings"),
      vault: all("SELECT name FROM sqlite_master WHERE name = '_appos_oauth'").length ? all("SELECT * FROM _appos_oauth") : null,
    };
  }
  // What the app does next in each file: the next id must not be one that was ever used.
  add() {
    this.ctx.storage.sql.exec("INSERT INTO notes (folder, text) VALUES (2, 'after')");
    return this.ctx.storage.sql.exec("SELECT max(id) AS id FROM notes").one().id;
  }
}`;

let mf: { dispatchFetch(url: string): Promise<Response>; dispose(): Promise<void> };
const call = async (path: string) => {
  const res = await mf.dispatchFetch(`http://fork${path}`);
  const text = await res.text();
  assert.equal(res.status, 200, text);
  return JSON.parse(text);
};

before(async () => {
  const bundled = (await build({ entryPoints: ["workers/cloud/fork-copy.ts"], bundle: true, write: false, format: "esm", platform: "neutral", logLevel: "error" })).outputFiles[0].text;
  // A supervisor as AppRunner is one: it starts its file's facet as the app or as the copier, never both.
  const main = `import { DurableObject } from "cloudflare:workers";
import { COPIER, COPIER_CLASS, copyDatabase } from "./fork-copy.js";
const APP = ${JSON.stringify(APP)};
export class File extends DurableObject {
  #facet(cls) {
    return this.ctx.facets.get("app", async () => {
      const w = this.env.LOADER.get("fork-test:" + cls, async () => ({ compatibilityDate: "2026-12-01", mainModule: "m.js", modules: { "m.js": cls === "App" ? APP : COPIER } }));
      return { class: w.getDurableObjectClass(cls) };
    });
  }
  #stop() {
    try { this.ctx.facets.abort("app", new Error("stopped")); } catch {}
  }
  app(method) { return this.#facet("App")[method](); }
  copier(method, ...args) { return this.#facet(COPIER_CLASS)[method](...args); }
  stop() { this.#stop(); }
  async forkInto(name) {
    this.#stop();
    const to = this.env.FILE.getByName(name);
    await to.stop();
    const stub = (file) => new Proxy({}, { get: (_, method) => (...args) => file.copier(method, ...args) });
    const copied = await copyDatabase(stub(this), stub(to));
    this.#stop();
    await to.stop();
    return copied;
  }
}
export default {
  async fetch(request, env) {
    const [, name, op, arg] = new URL(request.url).pathname.split("/");
    const file = env.FILE.getByName(name);
    try {
      return Response.json(op === "fork" ? await file.forkInto(arg) : await file.app(op));
    } catch (e) {
      return new Response(String(e && e.stack || e), { status: 500 });
    }
  },
};`;
  const { Miniflare } = await import(createRequire(createRequire(import.meta.url).resolve("wrangler/package.json")).resolve("miniflare"));
  mf = new Miniflare({
    workers: [
      {
        config: {
          name: "fork",
          compatibilityDate: "2026-12-01",
          compatibilityFlags: ["experimental"],
          manifest: { mainModule: "main.js", modules: { "main.js": { type: "esm", contents: main }, "fork-copy.js": { type: "esm", contents: bundled } } },
          env: { FILE: { type: "durable-object", worker: "fork", exportName: "File" }, LOADER: { type: "worker-loader" } },
          exports: { File: { type: "durable-object", storage: "sqlite" } },
        },
      },
    ],
  });
});
after(() => mf?.dispose());

test("a fork's database is the original's, without the vault", async () => {
  const original = await call("/original/seed");
  assert.equal(original.notes.n, 6990);
  assert.deepEqual(original.vault, [{ name: "tokens:google", value: "sealed-refresh-token", at: 1 }]);
  const copied = await call("/original/fork/copy");
  assert.equal(copied.tables, 5, "folders, notes, tags, log and search; never _appos_oauth or a shadow table");
  assert.equal(copied.entries, 301);
  const copy = await call("/copy/read");
  // The vault stays behind: the copy has no such table at all.
  assert.equal(copy.vault, null);
  assert.deepEqual({ ...copy, vault: undefined }, { ...original, vault: undefined });
  // The original is as it was, vault and all.
  assert.deepEqual(await call("/original/read"), original);
  // Both go on from the same counter: an id used before the fork is never given again in either.
  assert.equal(await call("/copy/add"), 7001);
  assert.equal(await call("/original/add"), 7001);
});
