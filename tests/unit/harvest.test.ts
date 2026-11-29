// Harvest (apps/harvest): agents post items to a file's webhook URL, a person
// lists and triages them, an agent triages them through the same URL, and the
// `harvest` CLI posts (with what it can find), lists and marks. It reads at a
// URL the file signs for that read, so a long item is two calls, not one per
// 2,000 characters of it (AUI-504).
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { ANSWER_CHARS, Items, PREVIEW_CHARS, WHOLE_CHARS, parsePost, type Item, type Listed, type Page } from "../../apps/harvest/backend/src/items";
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
const { Harvest, READ_TTL } = await import("../../apps/harvest/backend/src/index");

/** A Durable Object's SQL over node:sqlite. */
function memorySql() {
  const db = new DatabaseSync(":memory:");
  return { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
}

/** The request's caller, as the runtime's env.appos.caller() says it: a signed URL's GET runs as { roles: [], signed: true }. */
const callers = new AsyncLocalStorage<{ roles: string[]; signed?: boolean }>();
/** env.appos.signUrl as the platform answers it: a URL of `path` under the file's address, or undefined (no address). */
type SignUrl = (path: string, options: { ttlSeconds: number }) => Promise<string | undefined>;
/** A schedule the file asked for (env.appos.schedule): when, and its key. */
type Scheduled = { at: number; key: string };
/** Each file's platform, which a test (or serve()) gives a signer, and the schedules it was asked for. */
const platforms = new WeakMap<object, { signUrl?: SignUrl; scheduled: Scheduled[] }>();

/** A Harvest file; `sql` another's, for a second LiveWorker over the same items (one that can't sign, say). */
function harvest(webhookUrl = "https://hooks.example/h/abc", sql = memorySql()) {
  const ctx = { storage: { sql } };
  const platform: { signUrl?: SignUrl; scheduled: Scheduled[] } = { scheduled: [] };
  const appos = {
    webhookUrl: async () => webhookUrl,
    caller: () => callers.getStore(),
    signUrl: (path: string, options: { ttlSeconds: number }) => platform.signUrl?.(path, options),
    schedule: async (when: Date, _data: unknown, { key }: { key: string }) => void platform.scheduled.push({ at: when.getTime(), key }),
  };
  const file = new Harvest(ctx as never, { appos } as never);
  platforms.set(file, platform);
  return file;
}

/** A GET at a URL the file signed (here the file's address is the URL's origin), as the platform hands it to fetch(): the path inside the file, and nobody signed in. */
const signedGet = (file: InstanceType<typeof Harvest>, url: string, method = "GET") =>
  callers.run({ roles: [], signed: true }, () => file.fetch(new Request(`https://actor.local${new URL(url).pathname}`, { method })));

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
    expect(page.counts).toEqual({ new: 2, "in-progress": 0, snoozed: 0, park: 0, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });

    const set = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "park", note: "Later." }) }));
    expect(await set.json()).toEqual({ id, state: "park" });
    const parked = (await (await file.fetch(asOwner("/items?state=park"))).json()) as Page;
    expect(parked.items.map((i) => i.id)).toEqual([id]);
    expect(parked.counts).toEqual({ new: 1, "in-progress": 0, snoozed: 0, park: 1, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });
    expect((await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify({ state: "maybe" }) }))).status).toBe(400);
  });

  it("asks the page for a reason on every triage, and shows it with the item", async () => {
    const file = harvest();
    const { id } = (await (await file.onWebhook(hook("Search is slow", "text/plain"))).json()) as { id: string };
    const triage = async (body: object) => {
      const res = await file.fetch(asOwner(`/items/${id}`, { method: "POST", body: JSON.stringify(body) }));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const item = async () => ((await (await file.fetch(asOwner(`/items/${id}`))).json()) as Item);

    // No reason: refused, and nothing changes.
    for (const state of ["park", "kill", "new", "invalid", "needs-owner"])
      for (const body of [{ state }, { state, note: "   " }])
        expect(await triage(body), JSON.stringify(body)).toEqual({ status: 400, body: { error: "bad-mark", message: "Say why in a note: every status but in-progress needs one." } });
    expect(await triage({ state: "fixed", note: "Done." })).toMatchObject({ status: 400, body: { message: "fixed needs a link: the PR, commit or card." } });
    expect(await item()).toMatchObject({ state: "new" });
    expect((await item()).mark).toBeUndefined();

    // With one: the state, and the reason under the item.
    expect(await triage({ state: "park", note: " Not this month. " })).toEqual({ status: 200, body: { id, state: "park" } });
    expect((await item()).mark).toEqual({ state: "park", note: "Not this month.", links: [], at: expect.any(Number) });
    // The next reason replaces it; so does putting it back in New.
    expect((await triage({ state: "kill", note: "Not worth it." })).status).toBe(200);
    expect((await item()).mark).toMatchObject({ state: "kill", note: "Not worth it." });
    expect((await triage({ state: "new", note: "Pressed Kill by mistake." })).status).toBe(200);
    expect(await item()).toMatchObject({ state: "new", mark: { state: "new", note: "Pressed Kill by mistake." } });
    // Keep is gone: refused, with what to send instead.
    expect(await triage({ state: "keep" })).toEqual({ status: 400, body: { error: "bad-mark", message: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." } });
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
    const viewer = new Request(`https://actor.local/items/${id}`, { method: "POST", headers: { "x-appos-user": "v", "x-appos-roles": "viewer" }, body: JSON.stringify({ state: "kill", note: "Spam." }) });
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

  it("lets an agent list, filter and mark items through the webhook URL, with a note and links", async () => {
    const file = harvest();
    const post = async (o: object) => ((await (await file.onWebhook(hook(JSON.stringify(o)))).json()) as { id: string }).id;
    const a = await post({ text: "Board: the step list jumps\nwhen a run ends", card: "AUI-392", repo: "assistant-ui/board" });
    const b = await post({ text: "Search is slow", card: "AUI-400" });
    const c = await post({ text: "Add dark mode" });
    const call = async (o: object) => {
      const res = await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })));
      return { status: res.status, body: (await res.json()) as Record<string, unknown> };
    };
    const list = async (o: object = {}) => ((await call({ op: "list", ...o })).body as { items: Listed[] }).items;

    const all = await list();
    expect(all.map((i) => i.id)).toEqual([c, b, a]);
    expect(all[2]).toEqual({ id: a, created: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), status: "new", card: "AUI-392", repo: "assistant-ui/board", text: "Board: the step list jumps\nwhen a run ends", size: 42 });
    expect((await list({ card: "AUI-400" })).map((i) => i.id)).toEqual([b]);
    expect(await list({ since: Date.now() + 60_000 })).toEqual([]);
    // One by id (harvest show).
    expect((await list({ id: b })).map((i) => i.id)).toEqual([b]);
    expect(await list({ id: "h_nothing" })).toEqual([]);

    expect(await call({ op: "mark", id: a, status: "fixed", note: "Fixed the jump.", links: ["https://github.com/assistant-ui/appOS/pull/120", "AUI-421"] })).toEqual({ status: 200, body: { id: a, status: "fixed" } });
    expect((await call({ op: "mark", id: b, status: "invalid", note: "Can't reproduce: 40 ms on 5k cards." })).status).toBe(200);
    expect((await call({ op: "mark", id: c, status: "needs-owner", note: "A design call: which palette?", links: ["assistant-ui/appOS#99"] })).status).toBe(200);
    expect(await list({ status: "fixed" })).toEqual([expect.objectContaining({ id: a, status: "fixed", note: "Fixed the jump.", links: ["https://github.com/assistant-ui/appOS/pull/120", "AUI-421"] })]);
    expect(await list({ status: "new" })).toEqual([]);

    // The page sees each mark, counts the new states, and its own triage overrides the state but keeps the mark.
    const page = (await (await file.fetch(asOwner("/items"))).json()) as Page;
    expect(page.counts).toEqual({ new: 0, "in-progress": 0, snoozed: 0, park: 0, kill: 0, fixed: 1, invalid: 1, "needs-owner": 1 });
    expect(page.items.find((i) => i.id === c)!.mark).toEqual({ state: "needs-owner", note: "A design call: which palette?", links: ["assistant-ui/appOS#99"], at: expect.any(Number) });
    await file.fetch(asOwner(`/items/${c}`, { method: "POST", body: JSON.stringify({ state: "in-progress" }) }));
    const going = ((await (await file.fetch(asOwner("/items?state=in-progress"))).json()) as Page).items;
    expect(going.map((i) => [i.id, i.state, i.mark?.state])).toEqual([[c, "in-progress", "needs-owner"]]);
    expect((await (await file.fetch(asOwner("/items?state=needs-owner"))).json()) as Page).toMatchObject({ items: [] });

    // Refused: no note (on every status but in-progress), fixed with no link, a state that isn't one, a link that isn't one, too many, an unknown id or op.
    for (const bad of [
      { op: "mark", id: b, status: "invalid" },
      { op: "mark", id: b, status: "park", note: " " },
      { op: "mark", id: b, status: "kill" },
      { op: "mark", id: b, status: "new" },
      { op: "mark", id: b, status: "needs-owner" },
      { op: "mark", id: b, status: "fixed", links: ["AUI-1"] },
      { op: "mark", id: b, status: "fixed", note: "done" },
      { op: "mark", id: b, status: "maybe", note: "hmm" },
      { op: "mark", id: b, status: "park", note: "x", links: ["javascript:alert(1)"] },
      { op: "mark", id: b, status: "park", note: "x", links: ["AUI-1", "AUI-2", "AUI-3", "AUI-4"] },
      { op: "mark", id: b, status: "park", note: "x".repeat(501) },
      { op: "mark", id: b, status: "keep", note: "x" },
      { op: "list", status: "maybe" },
      { op: "list", since: "yesterday" },
      { op: "list", id: 7 },
      { op: "nope" },
    ])
      expect((await call(bad)).status, JSON.stringify(bad)).toBe(400);
    expect((await call({ op: "mark", id: b, status: "park" })).body).toEqual({ error: "bad-mark", message: "Say why in a note: every status but in-progress needs one." });
    expect((await list({ id: b }))[0]).toMatchObject({ status: "invalid", note: "Can't reproduce: 40 ms on 5k cards." });
    // Keep is gone, and an old client that sends it is told what to send instead.
    expect((await call({ op: "mark", id: b, status: "keep" })).body).toEqual({ error: "bad-mark", message: "Keep is gone: mark it park if it can wait, or in-progress if you're working on it." });
    // In progress needs no note, and keeps the one it had.
    expect(await call({ op: "mark", id: b, status: "in-progress" })).toEqual({ status: 200, body: { id: b, status: "in-progress" } });
    expect((await list({ id: b }))[0]).toMatchObject({ status: "in-progress", note: "Can't reproduce: 40 ms on 5k cards." });
    expect((await call({ op: "mark", id: "h_nothing", status: "park", note: "x" })).status).toBe(404);
    expect((await call({ op: "get", id: "h_nothing" })).status).toBe(404);
    // None of these became an item.
    expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items).toHaveLength(3);
  });

  it("answers an agent in pages that fit a webhook's 2,000 characters, and a long text in parts", async () => {
    const file = harvest();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) ids.unshift(((await (await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(i * 3)}`, "text/plain"))).json()) as { id: string }).id);
    // Quotes, newlines and emoji: escaped JSON is longer than its text, and an emoji is two UTF-16 units.
    const long = `A long log\n${'"quoted" 🙂 line\n'.repeat(400)}`;
    const big = ((await (await file.onWebhook(hook(long, "text/plain"))).json()) as { id: string }).id;
    ids.unshift(big);

    const call = async (o: object) => {
      const text = await (await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })))).text();
      expect(text.length).toBeLessThanOrEqual(ANSWER_CHARS);
      return JSON.parse(text);
    };
    const seen: Listed[] = [];
    let before: number | undefined;
    let pages = 0;
    do {
      const page = (await call({ op: "list", before })) as { items: Listed[]; next?: number };
      seen.push(...page.items);
      before = page.next;
      pages++;
    } while (before !== undefined);
    expect(seen.map((i) => i.id)).toEqual(ids);
    expect(pages).toBeGreaterThan(3);
    // The long one came alone and cut; get gives the rest by character, emoji and all.
    const first = seen[0]!;
    expect(first.size).toBe([...long].length);
    expect([...first.text].length).toBeLessThan(first.size);
    let text = first.text;
    while ([...text].length < first.size) text += ((await call({ op: "get", id: big, from: [...text].length })) as { text: string }).text;
    expect(text).toBe(long);
    expect(seen.slice(1).every((i) => [...i.text].length === i.size)).toBe(true);
  });

  it("signs a URL for a whole read, a minute long, that reads that listing and nothing else", async () => {
    const file = harvest();
    const signedPaths: { path: string; ttl: number }[] = [];
    platforms.get(file)!.signUrl = async (path, { ttlSeconds }) => {
      signedPaths.push({ path, ttl: ttlSeconds });
      return `https://harvest.example${path}?appos-sig=1.mac`;
    };
    const post = async (o: object) => ((await (await file.onWebhook(hook(JSON.stringify(o)))).json()) as { id: string }).id;
    const call = async (o: object) => {
      const text = await (await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })))).text();
      expect(text.length).toBeLessThanOrEqual(ANSWER_CHARS);
      return JSON.parse(text);
    };
    const read = async (url: string) => {
      const res = await signedGet(file, url);
      expect(res.status).toBe(200);
      return (await res.json()) as { items: Listed[]; next?: string };
    };
    // Quotes, newlines and emoji, longer than one answer; one longer than a read carries; a short one with a card.
    const long = `A long log\n${'"quoted" 🙂 line\n'.repeat(400)}`;
    const huge = `A huge log\n${"z".repeat(WHOLE_CHARS + 5000)}`;
    const a = await post({ text: long });
    const b = await post({ text: huge });
    const c = await post({ text: "Search is slow", card: "AUI-400" });

    const whole = await call({ op: "list", whole: true });
    expect(Object.keys(whole)).toEqual(["url"]);
    expect(signedPaths).toEqual([{ path: expect.stringMatching(/^\/read\/[A-Za-z0-9_-]+$/), ttl: READ_TTL }]);
    expect(READ_TTL).toBe(60);
    const { items, next } = await read(whole.url);
    expect(next).toBeUndefined();
    expect(items.map((i) => i.id)).toEqual([c, b, a]);
    // Each as op list gives it, its text whole (up to WHOLE_CHARS).
    expect(items[0]).toEqual((await call({ op: "list", id: c })).items[0]);
    expect(items[2]).toMatchObject({ text: long, size: [...long].length });
    expect(items[1]).toMatchObject({ text: huge.slice(0, WHOLE_CHARS), size: huge.length });

    // Filters ride in the signed path: one item (harvest show), a card, a status, none.
    expect((await read((await call({ op: "list", id: a, whole: true })).url)).items.map((i) => i.id)).toEqual([a]);
    expect((await read((await call({ op: "list", card: "AUI-400", whole: true })).url)).items.map((i) => i.id)).toEqual([c]);
    await call({ op: "mark", id: b, status: "invalid", note: "A test log." });
    expect((await read((await call({ op: "list", status: "invalid", whole: true })).url)).items.map((i) => [i.id, i.status])).toEqual([[b, "invalid"]]);
    expect((await read((await call({ op: "list", id: "h_nothing", whole: true })).url)).items).toEqual([]);
    // What op list refuses, whole or not.
    expect((await file.onWebhook(hook(JSON.stringify({ op: "list", status: "maybe", whole: true, text: "" })))).status).toBe(400);

    // At a signed URL: GET or HEAD of /read/<its query> only. Anything else is the address's answer for nothing (404).
    const path = new URL(whole.url).pathname;
    expect((await signedGet(file, whole.url, "HEAD")).status).toBe(200);
    for (const [url, method] of [
      [whole.url, "POST"],
      ["https://x/items", "GET"],
      [`https://x/items/${a}`, "GET"],
      ["https://x/url", "GET"],
      [`https://x${path}x!`, "GET"],
      ["https://x/read/bm90IGpzb24", "GET"],
      ["https://x/read/", "GET"],
    ] as const)
      expect((await signedGet(file, url, method)).status, `${method} ${url}`).toBe(404);
    // Without a signature (nobody, not signed): as before, sign in.
    expect((await file.fetch(new Request(`https://actor.local${path}`))).status).toBe(401);
    // Signed in, /read is nothing either: the page reads /items.
    expect((await file.fetch(asOwner(path))).status).toBe(404);
  });

  it("reads a long listing in pages, each signing the next; with no address to sign at, op list answers its page", async () => {
    const file = harvest();
    let signed = 0;
    platforms.get(file)!.signUrl = async (path) => `https://harvest.example${path}?appos-sig=${++signed}.mac`;
    for (let i = 0; i < 150; i++) await file.onWebhook(hook(`item ${i}`, "text/plain"));
    const first = (await (await file.onWebhook(hook(JSON.stringify({ op: "list", whole: true, text: "" })))).json()) as { url: string };
    const seen: Listed[] = [];
    let pages = 0;
    for (let url: string | undefined = first.url; url; pages++) {
      const page = (await (await signedGet(file, url)).json()) as { items: Listed[]; next?: string };
      seen.push(...page.items);
      url = page.next;
    }
    expect(pages).toBe(2);
    expect(seen.map((i) => i.text)).toEqual(Array.from({ length: 150 }, (_, i) => `item ${149 - i}`));

    // A file with no address (or a host without signed URLs): the page, 2,000 characters at a time, as before.
    platforms.get(file)!.signUrl = async () => undefined;
    const page = (await (await file.onWebhook(hook(JSON.stringify({ op: "list", whole: true, text: "" })))).json()) as { items: Listed[]; next?: number };
    expect(page.items[0]!.text).toBe("item 149");
    expect(page.next).toEqual(expect.any(Number));
  });

  it("adds the mark, state_by and back_at columns to a file from before triage, once, and keeps its items", () => {
    const sql = memorySql();
    const exec = (q: string, ...b: unknown[]) => sql.exec(q, ...b).toArray();
    // A file as build 2 made it: kept on the page (state_at, nobody recorded).
    exec(`CREATE TABLE items (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, at INTEGER NOT NULL, text TEXT NOT NULL, src TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'new', state_at INTEGER)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old123', 1, 'from before', '{"card":"AUI-1"}', 'keep', 2)`);
    exec(`INSERT INTO items (id, at, text, src, state, state_at) VALUES ('h_old456', 3, 'also from before', '{}', 'keep', 4)`);
    const items = new Items(exec);
    // Kept items go back to New, by Harvest itself.
    expect(items.get("h_old456")).toEqual({ id: "h_old456", at: 3, state: "new", text: "also from before", size: 16, from: {}, mark: { state: "new", note: "Was kept (Keep is gone).", links: [], at: expect.any(Number) }, changed: expect.any(Number), changedBy: "harvest" });
    expect(items.mark("h_old123", { state: "fixed", note: "done", links: ["AUI-1"] }, "agent", 5)).toBe("new");
    expect(items.mark("h_nothing", { state: "park", note: "x", links: [] }, "agent", 5)).toBeUndefined();
    // Its next start: the columns are there already.
    const again = new Items(exec);
    expect(again.get("h_old123")).toEqual({ id: "h_old123", at: 1, state: "fixed", text: "from before", size: 11, from: { card: "AUI-1" }, mark: { state: "fixed", note: "done", links: ["AUI-1"], at: 5 }, changed: 5, changedBy: "agent" });
  });

  it("puts every kept item back in New on its first start since Keep went, keeping its note and links", () => {
    const sql = memorySql();
    const exec = (q: string, ...b: unknown[]) => sql.exec(q, ...b).toArray();
    const items = new Items(exec);
    for (const id of ["h_noted1", "h_bare12", "h_parked", "h_odd123", "h_going1", "h_other1"]) items.add({ text: id, id }, 1);
    // As build 10 left them: an agent's keep with a note, a keep with no mark, a keep that kept a park's reason, a keep
    // whose mark isn't JSON, and an item in progress (no note) that kept a keep's mark.
    exec(`UPDATE items SET state = 'keep', state_by = 'agent', state_at = 2, mark = ? WHERE id = 'h_noted1'`, JSON.stringify({ state: "keep", note: "Follow-up on AUI-1.", links: ["AUI-1"], at: 2 }));
    exec(`UPDATE items SET state = 'keep', state_by = 'page', state_at = 2 WHERE id = 'h_bare12'`);
    exec(`UPDATE items SET state = 'keep', state_by = 'page', state_at = 3, mark = ? WHERE id = 'h_parked'`, JSON.stringify({ state: "park", note: "Not this month.", links: [], at: 2 }));
    exec(`UPDATE items SET state = 'keep', state_at = 2, mark = 'not json' WHERE id = 'h_odd123'`);
    exec(`UPDATE items SET state = 'in-progress', state_by = 'agent', state_at = 3, back_at = 99, mark = ? WHERE id = 'h_going1'`, JSON.stringify({ state: "keep", note: "Worth doing.", links: ["AUI-9"], at: 2 }));
    items.mark("h_other1", { state: "park", note: "Later.", links: [] }, "page", 2);

    const before = Date.now();
    const again = new Items(exec);
    const back = { state: "new", changedBy: "harvest", changed: expect.any(Number) };
    expect(again.get("h_noted1")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone): Follow-up on AUI-1.", links: ["AUI-1"] } });
    expect(again.get("h_bare12")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone).", links: [] } });
    expect(again.get("h_parked")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone): Not this month." } });
    expect(again.get("h_odd123")).toMatchObject({ ...back, mark: { state: "new", note: "Was kept (Keep is gone).", links: [] } });
    expect(again.get("h_noted1")!.changed).toBeGreaterThanOrEqual(before);
    // The item in progress stays as it is, with the keep's note under its own status.
    expect(again.get("h_going1")).toMatchObject({ state: "in-progress", changed: 3, changedBy: "agent", until: 99, mark: { state: "in-progress", note: "Was kept (Keep is gone): Worth doing.", links: ["AUI-9"] } });
    // Nothing else moves, and nothing is kept.
    expect(again.get("h_other1")).toMatchObject({ state: "park", changed: 2, changedBy: "page" });
    expect(again.list().counts).toEqual({ new: 4, "in-progress": 1, snoozed: 0, park: 1, kill: 0, fixed: 0, invalid: 0, "needs-owner": 0 });
    expect(exec(`SELECT count(*) AS n FROM items WHERE state = 'keep' OR mark LIKE '%"keep"%'`)).toEqual([{ n: 0 }]);
  });

  it("says when and by whom each status last changed, and lists what changed since", async () => {
    const file = harvest();
    const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
    const call = async (o: object) => (await (await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })))).json()) as { items: Listed[] };
    const [a, b, c] = [await post("One"), await post("Two"), await post("Three")];
    expect((await call({ op: "list" })).items.every((i) => i.changed === undefined && i.changedBy === undefined)).toBe(true);

    const before = Date.now();
    await call({ op: "mark", id: a, status: "invalid", note: "Can't reproduce." });
    await file.fetch(asOwner(`/items/${b}`, { method: "POST", body: JSON.stringify({ state: "kill", note: "Spam." }) }));
    // A CLI's token through REST is an agent, not the page.
    await file.fetch(new Request(`https://actor.local/items/${c}`, { method: "POST", headers: { "x-appos-user": "simon", "x-appos-roles": "owner", "x-appos-via": "cli" }, body: JSON.stringify({ state: "park", note: "Later." }) }));
    const changed = (await call({ op: "list", changedSince: before })).items;
    expect(changed.map((i) => [i.id, i.status, i.changedBy])).toEqual([
      [c, "park", "agent"],
      [b, "kill", "page"],
      [a, "invalid", "agent"],
    ]);
    expect(Date.parse(changed[0]!.changed!)).toBeGreaterThanOrEqual(before);
    expect((await call({ op: "list", changedSince: Date.now() + 60_000 })).items).toEqual([]);
    expect((await file.onWebhook(hook(JSON.stringify({ op: "list", changedSince: "today", text: "" })))).status).toBe(400);
  });

  it("puts an item in progress or snoozes it, and puts it back in New by itself: an hour with no mark, or the snooze's end", async () => {
    const t0 = Date.UTC(2026, 10, 28, 12);
    vi.useFakeTimers({ toFake: ["Date"], now: t0 });
    try {
      const file = harvest();
      const { scheduled } = platforms.get(file)!;
      const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
      const call = async (o: object) => {
        const res = await file.onWebhook(hook(JSON.stringify({ ...o, text: "" })));
        return { status: res.status, body: (await res.json()) as Record<string, unknown> };
      };
      const one = async (id: string) => ((await call({ op: "list", id })).body.items as Listed[])[0]!;
      const at = (ms: number) => vi.setSystemTime(t0 + ms);
      const [a, b, c] = [await post("One"), await post("Two"), await post("Three")];
      const H = 3600_000;

      // In progress needs no note, and is back in an hour.
      expect(await call({ op: "mark", id: a, status: "in-progress" })).toEqual({ status: 200, body: { id: a, status: "in-progress" } });
      expect(await one(a)).toMatchObject({ status: "in-progress", changedBy: "agent", until: new Date(t0 + H).toISOString() });
      // Snoozed needs a note and an until in the next year, and nothing else takes an until.
      for (const [bad, message] of [
        [{ status: "snoozed", note: "After the release." }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: t0 - 1 }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: t0 + 400 * 24 * H }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", note: "After the release.", until: "tomorrow" }, "snoozed needs until: when it comes back to New, within a year."],
        [{ status: "snoozed", until: t0 + 3 * H }, "Say why in a note: every status but in-progress needs one."],
        [{ status: "park", note: "Later.", until: t0 + 3 * H }, "until is for snoozed only."],
      ] as const)
        expect((await call({ op: "mark", id: b, ...bad })).body, JSON.stringify(bad)).toEqual({ error: "bad-mark", message });
      expect((await call({ op: "mark", id: b, status: "snoozed", note: "After the release.", until: t0 + 3 * H })).status).toBe(200);
      expect(await one(b)).toMatchObject({ status: "snoozed", note: "After the release.", until: new Date(t0 + 3 * H).toISOString() });
      // One schedule, at the soonest return.
      expect(scheduled.at(-1)).toEqual({ at: t0 + H, key: "back" });

      // Marked again, it stays: an hour from then.
      at(H / 2);
      await call({ op: "mark", id: a, status: "in-progress", note: "Still on it." });
      expect(scheduled.at(-1)).toEqual({ at: t0 + 1.5 * H, key: "back" });
      // A status that isn't in-progress or snoozed ends it.
      await call({ op: "mark", id: c, status: "in-progress" });
      await call({ op: "mark", id: c, status: "fixed", note: "Done.", links: ["AUI-527"] });
      expect((await one(c)).until).toBeUndefined();

      // The schedule's turn early: nothing is due, and it waits for the next.
      at(H);
      await file.onSchedule();
      expect((await one(a)).status).toBe("in-progress");
      expect(scheduled.at(-1)).toEqual({ at: t0 + 1.5 * H, key: "back" });
      at(1.5 * H);
      await file.onSchedule();
      expect(await one(a)).toMatchObject({ status: "new", changedBy: "harvest", changed: new Date(t0 + 1.5 * H).toISOString(), note: "An hour in progress with no mark." });
      expect((await one(a)).until).toBeUndefined();
      expect(scheduled.at(-1)).toEqual({ at: t0 + 3 * H, key: "back" });
      at(3 * H);
      const count = scheduled.length;
      await file.onSchedule();
      expect(await one(b)).toMatchObject({ status: "new", changedBy: "harvest", note: "Its snooze ended." });
      // Nothing left to come back; a second turn changes nothing.
      expect(scheduled.length).toBe(count);
      await file.onSchedule();
      expect((await one(b)).changed).toBe(new Date(t0 + 3 * H).toISOString());
      // The page shows it back in New, with why.
      const page = (await (await file.fetch(asOwner("/items?state=new"))).json()) as Page;
      expect(page.items.map((i) => [i.id, i.mark?.state, i.mark?.note])).toEqual([
        [b, "new", "Its snooze ended."],
        [a, "new", "An hour in progress with no mark."],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a triage call to a Harvest from before triage is refused, not kept as an item", () => {
    // What an older build's parsePost made of the CLI's calls: they carry `text: ""` for this.
    expect(parsePost("application/json", JSON.stringify({ op: "list", text: "" }))).toEqual({ error: expect.any(String) });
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

/**
 * A Harvest file behind a local HTTP server, as its webhook URL reaches it: POSTs only, the answer cut at 2,000
 * characters. And as its address reaches it at a URL it signed: GETs of /signed/<path>?appos-sig=<n> for a signature
 * it gave and that hasn't expired, as nobody (`reads`). `signs: false`: a file with no address to sign at.
 * `listIgnoresId`: list as Harvest's build 3 does, every item whatever `id` says (nor `whole`).
 */
async function serve(file: InstanceType<typeof Harvest>, { listIgnoresId = false, signs = true } = {}) {
  const seen: Record<string, unknown>[] = [];
  const reads: string[] = [];
  /** Each signature given: its path and when it expires. */
  const sigs = new Map<string, { path: string; until: number }>();
  const server = createServer(async (req: IncomingMessage, res) => {
    if (req.method === "GET") {
      const url = new URL(req.url ?? "/", "http://x");
      const sig = sigs.get(url.searchParams.get("appos-sig") ?? "");
      const path = url.pathname.replace(/^\/signed/, "");
      if (!sig || sig.path !== path || sig.until < Date.now() || req.headers.authorization) return void res.writeHead(401).end();
      reads.push(path);
      const answer = await signedGet(file, `https://actor.local${path}`);
      res.writeHead(answer.status, { "content-type": "application/json" });
      return void res.end(await answer.text());
    }
    if (req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    let body = Buffer.concat(chunks).toString("utf8");
    const call = JSON.parse(body) as Record<string, unknown>;
    seen.push(call);
    if (listIgnoresId && call.op === "list") body = JSON.stringify({ ...call, id: undefined, whole: undefined });
    const answer = await file.onWebhook(new Request("https://actor.local/_webhook", { method: "POST", headers: { "content-type": req.headers["content-type"] ?? "" }, body }));
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end((await answer.text()).slice(0, 2000));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  platforms.get(file)!.signUrl = async (path, { ttlSeconds }) => {
    if (!signs || listIgnoresId) return undefined;
    const sig = String(sigs.size + 1);
    sigs.set(sig, { path, until: Date.now() + ttlSeconds * 1000 });
    return `http://127.0.0.1:${port}/signed${path}?appos-sig=${sig}`;
  };
  return { url: `http://127.0.0.1:${port}/hook`, seen, reads, close: () => server.close() };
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

  it("lists and marks: post, list, mark, list again", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const id = (await run(["The step list jumps when a run ends", "--card", "AUI-392"], env)).out.trim();
      const other = (await run(["-"], env, `A whole log\n${"x".repeat(5000)}\n`)).out.trim();
      const listed = await run(["list", "--status", "new", "--json"], env);
      expect(listed.err).toBe("");
      const items = JSON.parse(listed.out) as Listed[];
      expect(items.map((i) => [i.id, i.status, i.card])).toEqual([
        [other, "new", undefined],
        [id, "new", "AUI-392"],
      ]);
      // Whole, though the log is longer than one answer.
      expect(items[0]!.text).toBe(`A whole log\n${"x".repeat(5000)}\n`);
      expect((await run(["list", "--card", "AUI-392", "--since", "1h", "--json"], env)).out).toContain(id);

      const marked = await run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "https://github.com/assistant-ui/board/pull/7", "--link=AUI-392"], env);
      expect(marked).toEqual({ code: 0, out: `${id} fixed\n`, err: "" });
      expect((await run(["mark", other, "invalid", "--note", "Not a bug: the log is from a stale build."], env)).code).toBe(0);
      const fixed = await run(["list", "--status", "fixed"], env);
      expect(fixed.out).toBe(`${id}  fixed  AUI-392  ${items[1]!.created.slice(0, 16).replace("T", " ")}\n  The step list jumps when a run ends\n  -> fixed: Fixed in the step list. (https://github.com/assistant-ui/board/pull/7, AUI-392)\n\n`);
      expect((await run(["list", "--status", "new"], env)).err).toBe("No items.\n");

      // What Harvest refuses comes back as its own words; what the CLI can tell, before it sends.
      expect(await run(["mark", id, "fixed", "--note", "again"], env)).toMatchObject({ code: 1, err: "Harvest answered 400: fixed needs a link: the PR, commit or card.\n" });
      expect((await run(["mark", id, "fixed"], env)).code).toBe(2);
      expect((await run(["list", "--note", "x"], env)).code).toBe(2);
      expect((await run(["list", "--since", "soon"], env)).code).toBe(2);
      expect((await run(["Hello", "--status", "new"], env)).code).toBe(2);
      // Posts that start with these words are still posts.
      expect((await run(["list view is slow"], env)).code).toBe(0);
      expect((await run(["--", "mark", "these", "two", "words"], env)).code).toBe(0);
      expect((await run(["The", "board", "is", "slow"], env)).code).toBe(0);
      expect(((await (await file.fetch(asOwner("/items?state=new"))).json()) as Page).items.map((i) => i.text)).toEqual(["The board is slow", "mark these two words", "list view is slow"]);
    } finally {
      at.close();
    }
  });

  it("marks with a note for every status but in-progress, and lists what changed since", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
      const [id, other] = [await post("The step list jumps"), await post("A stale log")];
      // Every status but in-progress says why, before anything is sent.
      for (const status of ["park", "kill", "new", "invalid", "needs-owner"])
        expect(await run(["mark", other, status, "--note", " "], env), status).toEqual({ code: 2, out: "", err: `harvest mark ${status} needs --note "<why>": every status but in-progress says why.\n` });
      expect(at.seen).toEqual([]);
      expect((await run(["mark", other, "invalid", "--note", "Not a bug: the log is from a stale build."], env)).code).toBe(0);
      // Keep is gone: Harvest says what to send instead.
      expect(await run(["mark", id, "keep"], env)).toEqual({ code: 1, out: "", err: `Harvest answered 400: Keep is gone: mark it park if it can wait, or in-progress if you're working on it.\n` });
      expect(await run(["mark", id, "park", "--note", "Later."], env)).toEqual({ code: 0, out: `${id} park\n`, err: "" });

      const changed = JSON.parse((await run(["list", "--changed-since", "1h", "--json"], env)).out) as Listed[];
      expect(changed.map((i) => [i.id, i.status, i.note, i.changedBy])).toEqual([
        [other, "invalid", "Not a bug: the log is from a stale build.", "agent"],
        [id, "park", "Later.", "agent"],
      ]);
      expect((await run(["list", "--changed-since", "soon"], env)).err).toMatch(/^--changed-since is 30m/);
    } finally {
      at.close();
    }
  });

  it("puts an item in progress with no note, and snoozes one --until a time", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const post = async (text: string) => ((await (await file.onWebhook(hook(text, "text/plain"))).json()) as { id: string }).id;
      const [id, other] = [await post("The step list jumps"), await post("Dark mode")];
      expect(await run(["mark", id, "in-progress"], env)).toEqual({ code: 0, out: `${id} in-progress
`, err: "" });
      // What the CLI can tell, before it sends.
      expect(await run(["mark", other, "snoozed", "--note", "After the release."], env)).toEqual({ code: 2, out: "", err: "harvest mark snoozed needs --until <when>: when it comes back to new.\n" });
      expect(await run(["mark", other, "park", "--note", "x", "--until", "2d"], env)).toEqual({ code: 2, out: "", err: "--until is for snoozed only.\n" });
      expect((await run(["mark", other, "snoozed", "--note", "x", "--until", "soon"], env)).err).toMatch(/^--until is 30m/);
      const sent = at.seen.length;
      const before = Date.now();
      expect(await run(["mark", other, "snoozed", "--until", "2d", "--note", "After the release."], env)).toEqual({ code: 0, out: `${other} snoozed
`, err: "" });
      const until = at.seen[sent]!.until as number;
      expect(until - before).toBeGreaterThanOrEqual(2 * 86_400_000);
      expect(until - Date.now()).toBeLessThanOrEqual(2 * 86_400_000);
      const snoozed = await run(["list", "--status", "snoozed"], env);
      expect(snoozed.out).toContain(`${other}  snoozed  until ${new Date(until).toISOString().slice(0, 16).replace("T", " ")}`);
      expect(snoozed.out).toContain("-> snoozed: After the release.");
    } finally {
      at.close();
    }
  });

  it("shows one item by id, whole, with its mark", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      const text = `A whole log\n${"x".repeat(5000)}\n`;
      const id = (await run(["-", "--card", "AUI-458"], env, text)).out.trim();
      for (let i = 0; i < 20; i++) await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(40)}`, "text/plain"));
      await run(["mark", id, "fixed", "--note", "Fixed in the step list.", "--link", "AUI-458"], env);

      const before = at.seen.length;
      const shown = JSON.parse((await run(["show", id, "--json"], env)).out) as Listed;
      expect(shown).toEqual({ id, created: expect.any(String), status: "fixed", card: "AUI-458", repo: expect.any(String), text, size: text.length, note: "Fixed in the step list.", links: ["AUI-458"], changed: expect.any(String), changedBy: "agent" });
      // One webhook call for a URL to read it (by id) at, then one GET there.
      expect(at.seen.slice(before)).toEqual([{ op: "list", id, whole: true, text: "" }]);
      expect(at.reads).toHaveLength(1);
      const printed = await run(["show", id], env);
      expect(printed.err).toBe("");
      expect(printed.out).toBe(`${id}  fixed  AUI-458  ${shown.created.slice(0, 16).replace("T", " ")}\n  A whole log\n  ${"x".repeat(5000)}\n  -> fixed: Fixed in the step list. (AUI-458)\n\n`);

      expect(await run(["show", "h_nothing1"], env)).toEqual({ code: 1, out: "", err: "No item h_nothing1 in this Harvest.\n" });
      expect((await run(["show", "not an id!"], env)).code).toBe(2);
      expect((await run(["show"], env)).code).toBe(2);
    } finally {
      at.close();
    }
  });

  it("shows and lists a long item in two calls, and prints it as reading it in parts does", async () => {
    const sql = memorySql();
    const file = harvest(undefined, sql);
    const signing = await serve(file);
    const parts = await serve(harvest(undefined, sql), { signs: false });
    try {
      // Longer than the CLI prints (MAX_TEXT): its first 64 Ki characters, then how long it is.
      const huge = `A huge log\n${"y".repeat(WHOLE_CHARS + 3000)}`;
      const big = `A long log\n${'"quoted" 🙂 line\n'.repeat(2000)}`;
      const hugeId = (await run(["-"], { HARVEST_URL: signing.url }, huge)).out.trim();
      const bigId = (await run(["-", "--card", "AUI-504"], { HARVEST_URL: signing.url }, big)).out.trim();
      for (let i = 0; i < 5; i++) await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(40)}`, "text/plain"));

      for (const id of [hugeId, bigId]) {
        const calls = signing.seen.length;
        const reads = signing.reads.length;
        const shown = await run(["show", id], { HARVEST_URL: signing.url });
        expect(shown.err).toBe("");
        expect([signing.seen.length - calls, signing.reads.length - reads]).toEqual([1, 1]);
        // Through a Harvest that can't sign: one call per 2,000 characters, and the same words.
        const before = parts.seen.length;
        const old = await run(["show", id], { HARVEST_URL: parts.url });
        expect(parts.seen.length - before).toBeGreaterThan(9);
        if (id === bigId) expect(shown.out).toBe(old.out);
      }
      const hugeShown = JSON.parse((await run(["show", hugeId, "--json"], { HARVEST_URL: signing.url })).out) as Listed;
      expect(hugeShown).toMatchObject({ text: huge.slice(0, WHOLE_CHARS), size: huge.length });
      const printed = (await run(["show", hugeId], { HARVEST_URL: signing.url })).out;
      expect(printed.endsWith(`${"y".repeat(100)}\n  [… cut: ${huge.length} characters in all]\n\n`)).toBe(true);

      const calls = signing.seen.length;
      const reads = signing.reads.length;
      const listed = await run(["list"], { HARVEST_URL: signing.url });
      expect([signing.seen.length - calls, signing.reads.length - reads]).toEqual([1, 1]);
      const oldList = await run(["list"], { HARVEST_URL: parts.url });
      // The same, but for where a text over 64 Ki characters stops: now at exactly that many.
      const drop = (out: string) => out.split("\n\n").filter((block) => !block.startsWith(hugeId));
      expect(drop(listed.out)).toEqual(drop(oldList.out));
      expect(listed.out).toContain(`${"y".repeat(100)}\n  [… cut: ${huge.length} characters in all]\n\n`);
      expect(JSON.parse((await run(["list", "--json", "--card", "AUI-504"], { HARVEST_URL: signing.url })).out)).toEqual(JSON.parse((await run(["list", "--json", "--card", "AUI-504"], { HARVEST_URL: parts.url })).out));
    } finally {
      signing.close();
      parts.close();
    }
  });

  it("finds an item by paging when the Harvest's list doesn't take an id yet (build 3)", async () => {
    const file = harvest();
    const at = await serve(file, { listIgnoresId: true });
    try {
      const env = { HARVEST_URL: at.url };
      const id = (await run(["The oldest item"], env)).out.trim();
      for (let i = 0; i < 30; i++) await file.onWebhook(hook(`Item ${i}: ${"words ".repeat(40)}`, "text/plain"));
      const shown = await run(["show", id, "--json"], env);
      expect(shown.err).toBe("");
      expect(JSON.parse(shown.out)).toMatchObject({ id, text: "The oldest item" });
    } finally {
      at.close();
    }
  });

  it("refuses a first word that reads like a command instead of posting it", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      const env = { HARVEST_URL: at.url };
      expect(await run(["show", "h_x"], env)).toMatchObject({ code: 2, out: "" });
      const get = await run(["get", "h_x"], env);
      expect(get).toMatchObject({ code: 2, out: "" });
      expect(get.err).toBe(`harvest has no command "get" (it has list, show, mark, url), so this wasn't posted. To post it, quote the whole text: harvest "get h_x" (or harvest -- get h_x).\n`);
      for (const argv of [["status"], ["mark", "h_x"], ["mark", "h_x", "keep", "now"], ["list", "new"], ["url", "a", "b"], ["triage", "h_x", "keep"], ["flaky"]])
        expect((await run(argv, env)).code, argv.join(" ")).toBe(2);
      expect(at.seen).toEqual([]);
      // Quoted, or after --, it's text.
      expect((await run(["show h_x is missing"], env)).code).toBe(0);
      expect((await run(["--", "flaky"], env)).code).toBe(0);
      expect(((await (await file.fetch(asOwner("/items"))).json()) as Page).items.map((i) => i.text)).toEqual(["flaky", "show h_x is missing"]);
    } finally {
      at.close();
    }
  });

  it("stops quietly when its reader does (harvest list | head)", async () => {
    const file = harvest();
    const at = await serve(file);
    try {
      for (let i = 0; i < 40; i++) await file.onWebhook(hook(`item ${i}\n${"some text ".repeat(50)}`, "text/plain"));
      const done = await new Promise<{ code: number | null; err: string }>((resolve) => {
        const p = spawn(process.execPath, [CLI, "list"], { env: { PATH: process.env.PATH ?? "", HOME: tmpdir(), HARVEST_URL: at.url } });
        let err = "";
        p.stderr.on("data", (d) => (err += d));
        // Like head: read the first chunk, then go.
        p.stdout.once("data", () => p.stdout.destroy());
        p.on("close", (code) => resolve({ code, err }));
      });
      expect(done).toEqual({ code: 0, err: "" });
    } finally {
      at.close();
    }
  });

  it("saves its address for later posts, readable by its user only", async () => {
    const file = harvest();
    const at = await serve(file);
    const config = mkdtempSync(join(tmpdir(), "harvest-cli-"));
    try {
      expect((await run(["Hello from a test"], { XDG_CONFIG_HOME: config })).code).toBe(1);
      expect((await run(["url", at.url], { XDG_CONFIG_HOME: config })).code).toBe(0);
      const saved = join(config, "harvest/config.json");
      expect(JSON.parse(readFileSync(saved, "utf8"))).toEqual({ url: at.url });
      expect(statSync(saved).mode & 0o777).toBe(0o600);
      expect((await run(["url"], { XDG_CONFIG_HOME: config })).out.trim()).toBe(at.url);
      const posted = await run(["Hello from a test"], { XDG_CONFIG_HOME: config });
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
