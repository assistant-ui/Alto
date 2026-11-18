// Live files (cloud/livefile.ts) through the dashboard worker: made with no
// sign-in, opened only with the link's key, edits synced to everyone who has
// it open, and the size and creation limits. No browser: WebSockets from Node.
import { expect, test } from "@playwright/test";
import { DASHBOARD } from "./apps";
import {
  CREATES_PER_HOUR,
  FILE_ID_RE,
  FILE_KEY_PROTOCOL,
  FILE_KEY_RE,
  FILE_PROTOCOL,
  MAX_FILE_BYTES,
  randomToken,
  type FileMessage,
} from "../../src/livefile/protocol";

const WS = DASHBOARD.replace(/^http/, "ws");
const APP = "did:web:appos.assistant-ui.workers.dev:apps:markdown";
/** Each test makes files from its own address, so the limits don't cross. */
const testIp = () => `198.51.100.${Math.floor(Math.random() * 250) + 1}-${randomToken(4)}`;

function create(data: string, opts: { ip?: string; origin?: string | null; app?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-test-client-ip": opts.ip ?? testIp() };
  if (opts.origin !== null) headers.origin = opts.origin ?? DASHBOARD;
  return fetch(`${DASHBOARD}/api/cloud/files`, { method: "POST", headers, body: JSON.stringify({ app: opts.app ?? APP, data }) });
}

async function made(data: string) {
  const res = await create(data);
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; key: string };
}

const info = (id: string, key?: string) =>
  fetch(`${DASHBOARD}/api/cloud/files/${id}`, { headers: key ? { "x-appos-file-key": key } : {} });

/** A socket and the messages it got. Rejects if the file refuses it. */
async function connect(id: string, key: string, origin = DASHBOARD) {
  const ws = new WebSocket(`${WS}/api/cloud/files/${id}/connect`, {
    protocols: [FILE_PROTOCOL, FILE_KEY_PROTOCOL + key],
    headers: { origin },
  } as never);
  const got: FileMessage[] = [];
  ws.addEventListener("message", (e) => got.push(JSON.parse(String(e.data))));
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve());
    ws.addEventListener("error", () => reject(new Error("refused")));
  });
  const next = async <T extends FileMessage["t"]>(t: T, n = 1) => {
    await expect.poll(() => got.filter((m) => m.t === t).length, { timeout: 5000 }).toBeGreaterThanOrEqual(n);
    return got.filter((m) => m.t === t)[n - 1] as Extract<FileMessage, { t: T }>;
  };
  return { ws, got, next, put: (data: string) => ws.send(JSON.stringify({ t: "put", data })) };
}

test("anyone makes a file without signing in, and only its key opens it", async () => {
  const f = await made("# Hello\n");
  expect(f.id).toMatch(FILE_ID_RE);
  expect(f.key).toMatch(FILE_KEY_RE);
  const ok = await info(f.id, f.key);
  expect(ok.status).toBe(200);
  expect(await ok.json()).toMatchObject({ app: APP, rev: 1, data: "# Hello\n" });
  // No key, a wrong key and an unknown file all look the same.
  expect((await info(f.id)).status).toBe(404);
  expect((await info(f.id, randomToken(16))).status).toBe(404);
  expect((await info(randomToken(8), f.key)).status).toBe(404);
  await expect(connect(f.id, randomToken(16))).rejects.toThrow();
});

test("other sites can't make files or connect", async () => {
  expect((await create("x", { origin: "https://evil.example" })).status).toBe(403);
  expect((await create("x", { origin: null })).status).toBe(403);
  const f = await made("x");
  await expect(connect(f.id, f.key, "https://evil.example")).rejects.toThrow();
});

test("edits sync live to everyone who has the file open", async () => {
  const f = await made("one");
  const a = await connect(f.id, f.key);
  const b = await connect(f.id, f.key);
  expect(await a.next("welcome")).toMatchObject({ rev: 1, data: "one" });
  expect((await b.next("welcome")).data).toBe("one");

  a.put("two");
  expect(await a.next("ack")).toEqual({ t: "ack", rev: 2 });
  expect(await b.next("data")).toEqual({ t: "data", rev: 2, data: "two" });
  b.put("three");
  expect(await a.next("data")).toEqual({ t: "data", rev: 3, data: "three" });
  // A writer doesn't hear its own write back: b heard only a's.
  expect(b.got.filter((m) => m.t === "data")).toEqual([{ t: "data", rev: 2, data: "two" }]);

  // A later opener, over a socket or plain GET, gets the newest text.
  const c = await connect(f.id, f.key);
  expect(await c.next("welcome")).toMatchObject({ rev: 3, data: "three" });
  expect(await (await info(f.id, f.key)).json()).toMatchObject({ rev: 3, data: "three" });
  for (const s of [a, b, c]) s.ws.close();
});

test(`files are capped at ${MAX_FILE_BYTES / 1024} KB`, async () => {
  expect((await create("x".repeat(MAX_FILE_BYTES + 1))).status).toBe(413);
  const f = await made("x".repeat(MAX_FILE_BYTES));
  const a = await connect(f.id, f.key);
  await a.next("welcome");
  a.put("é".repeat(MAX_FILE_BYTES / 2 + 1));
  expect(await a.next("error")).toMatchObject({ code: "too-big" });
  expect((await (await info(f.id, f.key)).json()).rev).toBe(1);
  a.ws.close();
});

test("a file must name an app by its DID", async () => {
  expect((await create("x", { app: "markdown" })).status).toBe(400);
});

test(`one address makes at most ${CREATES_PER_HOUR} files an hour`, async () => {
  const ip = testIp();
  for (let i = 0; i < CREATES_PER_HOUR; i++) expect((await create(`n${i}`, { ip })).status).toBe(201);
  const refused = await create("one more", { ip });
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
  expect(((await refused.json()) as { error: string }).error).toBe("rate-limited");
  // Another address is unaffected.
  expect((await create("elsewhere")).status).toBe(201);
});

test("whoever has the link can delete the file; it ends open sockets", async () => {
  const f = await made("bye");
  const a = await connect(f.id, f.key);
  await a.next("welcome");
  const closed = new Promise<number>((r) => a.ws.addEventListener("close", (e) => r(e.code)));
  const del = (key: string, origin: string | null = DASHBOARD) =>
    fetch(`${DASHBOARD}/api/cloud/files/${f.id}`, { method: "DELETE", headers: { "x-appos-file-key": key, ...(origin ? { origin } : {}) } });
  expect((await del(randomToken(16))).status).toBe(404);
  expect((await del(f.key, null)).status).toBe(403);
  expect((await del(f.key)).status).toBe(204);
  expect(await closed).toBe(4000);
  expect((await info(f.id, f.key)).status).toBe(404);
});

test("agents write over plain HTTP; baseRev refuses stale writes", async () => {
  const f = await made("one");
  const a = await connect(f.id, f.key);
  await a.next("welcome");
  const put = (body: unknown, origin: string | null = DASHBOARD) =>
    fetch(`${DASHBOARD}/api/cloud/files/${f.id}`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-appos-file-key": f.key, ...(origin ? { origin } : {}) },
      body: JSON.stringify(body),
    });
  expect((await put({ data: "two" }, null)).status).toBe(403);
  const ok = await put({ data: "two", baseRev: 1 });
  expect(await ok.json()).toEqual({ rev: 2 });
  // Everyone with the file open sees it at once.
  expect(await a.next("data")).toEqual({ t: "data", rev: 2, data: "two" });
  const stale = await put({ data: "lost", baseRev: 1 });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: "conflict", rev: 2, data: "two" });
  expect((await put({ data: "three" })).status).toBe(200);
  expect(await (await info(f.id, f.key)).json()).toMatchObject({ rev: 3, data: "three" });
  expect((await put({ nope: 1 })).status).toBe(400);
  a.ws.close();
});
