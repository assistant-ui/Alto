// Harvest (apps/harvest): agents post items to a file's webhook URL, a person
// lists and triages them, and the `harvest` CLI posts with what it can find.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { Items, PREVIEW_CHARS, parsePost, type Item, type Page } from "../../apps/harvest/backend/items";
import { keysFromDidDocument, updateFeedsFromDidDocument } from "../../src/lib/swbn/identity";
import { parseSignedBundle, verifySignatures } from "../../src/lib/swbn/integrity";
import { readManifest } from "../../src/lib/swbn/manifest";
import { verifyDeploy } from "../../cloud/deploy";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const { Harvest } = await import("../../apps/harvest/backend/index");

/** A Durable Object's SQL over node:sqlite. */
function memorySql() {
  const db = new DatabaseSync(":memory:");
  return { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
}

function harvest(webhookUrl = "https://hooks.example/h/abc") {
  const ctx = { storage: { sql: memorySql() } };
  return new Harvest(ctx as never, { appos: { webhookUrl: async () => webhookUrl } } as never);
}

const asOwner = (path: string, init: RequestInit = {}) =>
  new Request(`https://actor.local${path}`, { ...init, headers: { "x-appos-user": "simon", "x-appos-roles": "owner", ...(init.headers as Record<string, string>) } });
const hook = (body: string, type = "application/json") => new Request("https://actor.local/_webhook", { method: "POST", headers: { "content-type": type }, body });

describe("a Harvest file", () => {
  it("takes a post, lists it newest first, and triages it", async () => {
    const file = harvest();
    const first = await file.onWebhook(hook(JSON.stringify({ text: "Board: the step list jumps\nwhen a run ends", card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234", nonsense: "dropped" })));
    expect(first.status).toBe(201);
    const { id } = (await first.json()) as { id: string };
    // Anything that isn't a JSON object with text is the text itself (a whole log is fine).
    expect((await file.onWebhook(hook("raw log line 1\nline 2", "text/plain"))).status).toBe(201);

    const page = (await (await file.fetch(asOwner("/items?state=new"))).json()) as Page;
    expect(page.items.map((i) => i.text)).toEqual(["raw log line 1\nline 2", "Board: the step list jumps\nwhen a run ends"]);
    expect(page.items[1]!.from).toEqual({ card: "AUI-392", repo: "assistant-ui/board", cwd: "/x", commit: "abc1234" });
    expect(page.counts).toEqual({ new: 2, keep: 0, park: 0, kill: 0 });

    const set = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "keep" }) }));
    expect(await set.json()).toEqual({ id, state: "keep" });
    const kept = (await (await file.fetch(asOwner("/items?state=keep"))).json()) as Page;
    expect(kept.items.map((i) => i.id)).toEqual([id]);
    expect(kept.counts).toEqual({ new: 1, keep: 1, park: 0, kill: 0 });
    expect((await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "maybe" }) }))).status).toBe(400);
  });

  it("keeps a client's id, so a repeated delivery is one item", async () => {
    const file = harvest();
    const body = JSON.stringify({ id: "h_client123", text: "once" });
    expect((await file.onWebhook(hook(body))).status).toBe(201);
    const again = await file.onWebhook(hook(body));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ id: "h_client123" });
    expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items).toHaveLength(1);
  });

  it("refuses an empty post and one over 1 MB", async () => {
    const file = harvest();
    expect((await file.onWebhook(hook("   ", "text/plain"))).status).toBe(400);
    expect((await file.onWebhook(hook("x".repeat(1024 * 1024 + 1), "text/plain"))).status).toBe(413);
  });

  it("lists a long item cut short, and gives it whole by id", async () => {
    const file = harvest();
    const text = `A long log\n${"y".repeat(PREVIEW_CHARS * 2)}`;
    const { id } = (await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string };
    const [listed] = ((await (await file.fetch(asOwner("/items"))).json()) as Page).items;
    expect(listed!.text).toHaveLength(PREVIEW_CHARS);
    expect(listed!.size).toBe(text.length);
    expect(((await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item).text).toBe(text);
  });

  it("answers its reads only through appOS, and triage only to owners and editors", async () => {
    const file = harvest();
    const { id } = (await (await file.onWebhook(hook("hi", "text/plain"))).json()) as { id: string };
    expect((await file.fetch(new Request("https://actor.local/items"))).status).toBe(401);
    const viewer = new Request(`https://actor.local/items/${id}`, { method: "POST", headers: { "x-appos-user": "v", "x-appos-roles": "viewer" }, body: JSON.stringify({ state: "kill" }) });
    expect((await file.fetch(viewer)).status).toBe(403);
    expect(await (await file.fetch(asOwner("/url"))).json()).toEqual({ url: "https://hooks.example/h/abc" });
  });

  it("pages older items", () => {
    const sql = memorySql();
    const many = new Items((q, ...b) => sql.exec(q, ...b).toArray());
    expect(many.list().items).toEqual([]);
    for (let i = 0; i < 105; i++) many.add({ text: `item ${i}` }, i);
    const first = many.list();
    expect(first.items).toHaveLength(100);
    expect(first.items[0]!.text).toBe("item 104");
    const rest = many.list({ before: first.next });
    expect(rest.items.map((i) => i.text)).toEqual(["item 4", "item 3", "item 2", "item 1", "item 0"]);
    expect(rest.next).toBeUndefined();
  });

  it("parses a post's provenance and drops what it doesn't know", () => {
    expect(parsePost("application/json", JSON.stringify({ text: "t", run: "r", id: "bad id!" }))).toEqual({ text: "t", from: { run: "r" } });
    expect(parsePost("application/json", "[1,2]")).toEqual({ text: "[1,2]", from: {} });
  });
});

// --- The CLI

const CLI = join(import.meta.dirname, "../../apps/harvest/cli/harvest.mjs");

function run(args: string[], env: Record<string, string>, stdin?: string): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? "", HOME: env.XDG_CONFIG_HOME ?? tmpdir(), ...env }, cwd: join(import.meta.dirname, "../..") });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve({ code: code ?? -1, out, err }));
    p.stdin.end(stdin ?? "");
  });
}

/** A Harvest file behind a local HTTP server, as its webhook URL reaches it. */
async function serve(file: InstanceType<typeof Harvest>) {
  const seen: Record<string, unknown>[] = [];
  const server = createServer(async (req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    seen.push(JSON.parse(body));
    const answer = await file.onWebhook(new Request("https://actor.local/_webhook", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body }));
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(await answer.text());
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}/hook`, seen, close: () => server.close() };
}

describe("the harvest CLI", () => {
  it("posts its text with provenance and prints the item's id", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const posted = await run(["The board's search is slow", "--card", "AUI-392"], { HARVEST_URL: at.url, CLAUDE_CODE_SESSION_ID: "sess-1" });
      expect(posted.err).toBe("");
      expect(posted.code).toBe(0);
      const id = posted.out.trim();
      expect(id).toMatch(/^h_[A-Za-z0-9_-]{12}$/);
      expect(at.seen[0]).toMatchObject({ id, text: "The board's search is slow", card: "AUI-392", run: "sess-1", cwd: join(import.meta.dirname, "../..") });
      expect(at.seen[0]!.commit).toMatch(/^[0-9a-f]{40}$/);
      expect(at.seen[0]!.repo).toBeTruthy();

      const piped = await run(["-"], { HARVEST_URL: at.url }, "a whole log\nline two\n");
      expect(piped.code).toBe(0);
      const page = (await (await file.fetch(asOwner("/items"))).json()) as Page;
      expect(page.items.map((i) => [i.id, i.text])).toEqual([
        [piped.out.trim(), "a whole log\nline two\n"],
        [id, "The board's search is slow"],
      ]);
    } finally {
      at.close();
    }
  });

  it("saves its address for later posts, readable by its user only", async () => {
    const file = harvest();
    const at = await serve(file);
    const config = mkdtempSync(join(tmpdir(), "harvest-cli-"));
    try {
      expect((await run(["hello"], { XDG_CONFIG_HOME: config })).code).toBe(1);
      expect((await run(["url", at.url], { XDG_CONFIG_HOME: config })).code).toBe(0);
      const saved = join(config, "harvest/config.json");
      expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ url: at.url });
      expect(statSync(saved).mode & 0o777).toBe(0o600);
      expect((await run(["url"], { XDG_CONFIG_HOME: config })).out.trim()).toBe(at.url);
      const posted = await run(["hello"], { XDG_CONFIG_HOME: config });
      expect(posted.code).toBe(0);
      expect(at.seen).toHaveLength(1);
    } finally {
      at.close();
    }
  });
});

describe("the published app (public/apps/harvest)", () => {
  const DID = "did:web:appos.assistant-ui.workers.dev:apps:harvest";
  const FEED = "https://appos.assistant-ui.workers.dev/apps/harvest/updates.json";
  const dir = join(import.meta.dirname, "../../public/apps/harvest");
  const doc = JSON.parse(readFileSync(join(dir, "did.json"), "utf8"));

  it("its DID document lists one key and the feed", () => {
    expect(doc.id).toBe(DID);
    expect(keysFromDidDocument(doc, DID)).toHaveLength(1);
    expect(updateFeedsFromDidDocument(doc, DID)).toEqual([FEED]);
  });

  it("every build is signed as its DID by that key", async () => {
    const feed = JSON.parse(readFileSync(join(dir, "updates.json"), "utf8")) as { versions: { version: string; build: number; src: string }[] };
    expect(feed.versions.length).toBeGreaterThan(0);
    for (const { version, build, src } of feed.versions) {
      const signed = parseSignedBundle(new Uint8Array(readFileSync(join(dir, src))));
      expect(signed.webBundleId).toBe(DID);
      expect(await verifySignatures(signed)).toEqual(keysFromDidDocument(doc, DID));
      expect(readManifest(signed.bundle)).toMatchObject({ version, build, did: DID, update: FEED, home: true });
    }
  });

  it("its newest build passes a host's deploy checks, with its Harvest LiveWorker", async () => {
    const verified = await verifyDeploy(new Uint8Array(readFileSync(join(dir, "harvest.swbn"))), undefined, { fetcher: async () => Response.json(doc) });
    expect(verified.record.did).toBe(DID);
    expect(verified.record.backend?.classes).toEqual(["Harvest"]);
  });
});
