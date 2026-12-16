// A LiveWorker that tries what an app's code might: the platform, the network, the walls, a crash.
import { DurableObject } from "cloudflare:workers";
import fs from "node:fs";
import net from "node:net";

// A new box loads this module again, so a new id: how a test tells a restarted box from the same one on any platform.
const BOOT = crypto.randomUUID();

const attempt = async (f) => {
  try {
    return { ok: await f() };
  } catch (e) {
    return { error: e.code ?? e.message };
  }
};

export class Probe extends DurableObject {
  #sql(q, ...a) {
    this.ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)");
    return this.ctx.storage.sql.exec(q, ...a);
  }
  async fetch(request) {
    const url = new URL(request.url);
    // A body with no end: a line each time the reader asks, after 20 ms.
    if (url.pathname === "/drip") {
      const line = new TextEncoder().encode("drip\n");
      return new Response(new ReadableStream({ pull: (c) => new Promise((r) => setTimeout(() => r(c.enqueue(line)), 20)) }));
    }
    const headers = {};
    for (const [k, v] of request.headers) headers[k] = v;
    return Response.json(
      { path: url.pathname, search: url.search, method: request.method, body: request.method === "GET" ? null : await request.text(), headers },
      { headers: { "x-appos-role": "owner", "x-mine": "kept" } },
    );
  }
  whoami() {
    return {
      identity: this.env.appos.identity,
      envKeys: Object.keys(this.env).sort(),
      processEnv: Object.keys(process.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING"),
    };
  }
  people() {
    return this.env.appos.profiles();
  }
  async keep(text) {
    await this.env.appos.blobs.put("note.txt", new TextEncoder().encode(text), { type: "text/plain" });
    const got = await this.env.appos.blobs.get("note.txt");
    return { size: got.size, text: await new Response(got.body).text(), list: (await this.env.appos.blobs.list()).map((b) => b.key) };
  }
  async listed() {
    return (await this.env.appos.blobs.list()).map((b) => b.key);
  }
  async sealed() {
    return (await this.env.appos.sealKey()).length;
  }
  async net(url) {
    return attempt(async () => {
      const res = await fetch(url);
      return { status: res.status, start: (await res.text()).slice(0, 80) };
    });
  }
  async escape(paths) {
    const out = {};
    for (const [name, path] of Object.entries(paths)) out[name] = await attempt(() => fs.readFileSync(path, "utf8").length);
    out.socket = await attempt(
      () =>
        new Promise((ok, no) =>
          net
            .connect(443, "93.184.215.14")
            .on("connect", () => ok("connected"))
            .on("error", no),
        ),
    );
    out.ownFile = await attempt(() => (fs.writeFileSync("mine.txt", "x"), fs.readFileSync("mine.txt", "utf8")));
    return out;
  }
  count() {
    this.#sql("INSERT INTO kv VALUES ('n', '1') ON CONFLICT (k) DO UPDATE SET v = CAST(v AS INTEGER) + 1");
    return Number(this.#sql("SELECT v FROM kv WHERE k = 'n'").one().v);
  }
  pid() {
    return process.pid;
  }
  boot() {
    return BOOT;
  }
  version() {
    return this.env.appos.version ?? null;
  }
  async onUpgrade(from, to) {
    const list = JSON.parse(this.#sql("SELECT v FROM kv WHERE k = 'upgrades'").toArray()[0]?.v ?? "[]");
    list.push([from, to]);
    this.#sql("INSERT INTO kv VALUES ('upgrades', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(list));
  }
  upgrades() {
    return JSON.parse(this.#sql("SELECT v FROM kv WHERE k = 'upgrades'").toArray()[0]?.v ?? "[]");
  }
  crash() {
    process.exit(3);
  }
  spin() {
    for (;;);
  }
}
