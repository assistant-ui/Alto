// node --test workers/cloud/relay-client.test.ts
// The webhook relay's deliveries, on node:sqlite and a fake clock. The cloud's queue (relay-queue.ts, what HookRelay
// keeps): a relay made before put-aside gets its column, a put-aside delivery isn't given before it is due nor taken by
// an old host's range ack, and put-aside ones never turn new webhooks away. A personal host's end (relay-client.ts)
// against that queue behind a fake fetch: a delivery the LiveWorker throws on is given again later, not lost, while the
// ones behind it come; only a throw on its last try, before keepMs runs out, drops it.
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mock, test } from "node:test";
import { RELAY_LIMITS, relayClient, type RelayDelivery } from "./relay-client.ts";
import { RelayQueue, type RelaySql } from "./relay-queue.ts";

/** Durable Object SQL's shape over node:sqlite. */
function sqlite(db = new DatabaseSync(":memory:")): RelaySql {
  return {
    exec(q, ...b) {
      const st = db.prepare(q);
      const args = b.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)) as never[];
      if (/^\s*select/i.test(q)) {
        const rows = st.all(...args) as Record<string, unknown>[];
        return { toArray: () => rows, rowsWritten: 0 };
      }
      const { changes } = st.run(...args);
      return { toArray: () => [], rowsWritten: Number(changes) };
    },
  };
}

const body = (s: string) => new TextEncoder().encode(s);

test("a relay from before put-aside gets the due column and keeps what waits", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE deliveries (seq INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, headers TEXT NOT NULL, body BLOB NOT NULL)`);
  db.prepare(`INSERT INTO deliveries (at, headers, body) VALUES (?, ?, ?)`).run(Date.now(), "[]", body("old"));
  const queue = new RelayQueue(sqlite(db));
  new RelayQueue(sqlite(db)); // Again: no second ALTER.
  assert.deepEqual(queue.ready().map((d) => [d.seq, atob(d.body)]), [[1, "old"]]);
  queue.later(1);
  assert.deepEqual(queue.ready(), []);
});

test("a put-aside delivery comes again when due, not before, and an old host's range ack doesn't take it", (t) => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const queue = new RelayQueue(sqlite());
  queue.add([], body("1"));
  mock.timers.tick(10_000);
  queue.add([], body("2"));
  assert.deepEqual(queue.ready().map((d) => d.seq), [1, 2]);
  // 1 threw: it waits as long as it has waited (10 s). 2 went through, acknowledged as a 9dc58a93 kit does, by range.
  queue.later(1);
  queue.ack(2);
  assert.deepEqual(queue.ready().map((d) => d.seq), []);
  assert.equal(queue.nextDue(), Date.now() + 10_000);
  mock.timers.tick(10_000);
  assert.deepEqual(queue.ready().map((d) => d.seq), [1]);
  // Given again, it is no longer aside: a range ack after it takes it.
  queue.ack(1);
  assert.equal(queue.oldest(), null);
});

test("put-aside deliveries don't count toward the backlog; past their own cap the oldest goes, logged", (t) => {
  const logged = t.mock.method(console, "log", () => {});
  const queue = new RelayQueue(sqlite());
  for (let i = 0; i < RELAY_LIMITS.waiting; i++) assert.ok(queue.add([], body(`bad ${i}`)));
  assert.equal(queue.add([], body("refused")), false);
  // The LiveWorker throws on every one of them: each is put aside, and past RELAY_LIMITS.aside the oldest goes.
  for (let found = queue.ready(); found.length; found = queue.ready()) for (const d of found) queue.later(d.seq);
  for (let i = 0; i < RELAY_LIMITS.waiting; i++) assert.ok(queue.add([], body(`new ${i}`)), `new ${i}`);
  const drops = logged.mock.calls.map((c) => JSON.parse(c.arguments[0] as string) as { event: string; count: number });
  assert.ok(drops.every((d) => d.event === "relay-aside-dropped"));
  assert.equal(drops.reduce((n, d) => n + d.count, 0), RELAY_LIMITS.waiting - RELAY_LIMITS.aside);
});


const CLOUD = "https://cloud.example.test";
const RELAY = { pull: `${CLOUD}/api/cloud/cli/relay/r1/pull` };

/** The relay's routes as relay.ts answers them, over a RelayQueue. */
function fakeRelay() {
  const queue = new RelayQueue(sqlite());
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname } = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    if (pathname.endsWith("/pull")) return Response.json({ deliveries: queue.ready() });
    if (pathname.endsWith("/ack")) return (queue.ack(body.upTo, body.seqs), Response.json({ ok: true }));
    if (pathname.endsWith("/later")) return (queue.later(body.seq), Response.json({ ok: true }));
    return new Response(null, { status: 404 });
  };
  const send = (text: string) => assert.ok(queue.add([], new TextEncoder().encode(text)), `accepted: ${text}`);
  return { queue, send, fetch: fetch as typeof globalThis.fetch };
}

function setup(t: { after(fn: () => void): void }, onDelivery: (d: RelayDelivery, text: string) => void) {
  mock.timers.enable({ apis: ["Date"], now: 0 });
  t.after(() => mock.timers.reset());
  const relay = fakeRelay();
  const dropped: string[] = [];
  const handled: string[] = [];
  const client = relayClient({ cloud: CLOUD, token: async () => "token", fetch: relay.fetch, onDropped: (d) => void dropped.push(new TextDecoder().decode(d.body)) });
  const handle = async (d: RelayDelivery) => {
    const text = new TextDecoder().decode(d.body);
    onDelivery(d, text);
    handled.push(text);
  };
  /** A round every `stepMs` of the fake clock, until nothing waits or `untilMs`. */
  const drain = async (stepMs: number, untilMs: number) => {
    while (relay.queue.oldest() !== null && Date.now() <= untilMs) {
      await client.once(RELAY, handle, 0);
      mock.timers.tick(stepMs);
    }
  };
  return { relay, client, handle, handled, dropped, drain };
}

test("the LiveWorker down for a minute: the webhook is delivered once it is back", async (t) => {
  const { relay, handled, dropped, drain } = setup(t, () => {
    if (Date.now() < 60_000) throw new Error("503 from the actor");
  });
  relay.send("1");
  await drain(1000, 10 * 60_000);
  assert.deepEqual(handled, ["1"]);
  assert.deepEqual(dropped, []);
});

test("a delivery put aside isn't taken by the ack of one that came after it, and is delivered later", async (t) => {
  let down = true;
  const { relay, client, handle, handled, drain } = setup(t, (_d, text) => {
    if (text === "1" && down) throw new Error("503 from the actor");
  });
  relay.send("1");
  await client.once(RELAY, handle, 0);
  relay.send("2");
  await client.once(RELAY, handle, 0);
  assert.deepEqual(handled, ["2"]);
  assert.notEqual(relay.queue.oldest(), null);
  down = false;
  await drain(1000, 60_000);
  assert.deepEqual(handled, ["2", "1"]);
});

test("a LiveWorker that always throws on some: 150 new webhooks are all accepted and delivered", async (t) => {
  t.mock.method(console, "log", () => {});
  const { relay, client, handle, handled } = setup(t, (_d, text) => {
    if (text.startsWith("bad")) throw new Error("unknown event type");
  });
  for (let i = 0; i < 150; i++) {
    relay.send(`bad ${i}`);
    await client.once(RELAY, handle, 0);
    mock.timers.tick(60_000);
  }
  for (let i = 0; i < 150; i++) relay.send(`new ${i}`), await client.once(RELAY, handle, 0);
  assert.deepEqual(handled.filter((h) => h.startsWith("new")), Array.from({ length: 150 }, (_, i) => `new ${i}`));
});

test("a delivery that keeps failing is dropped on its last try, by the cloud's clock, and not before", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { relay, handled, dropped, drain } = setup(t, (_d, text) => {
    if (text === "1") throw new Error("unknown event type");
  });
  relay.send("1");
  relay.send("2");
  let droppedAt = 0;
  while (relay.queue.oldest() !== null && Date.now() <= 2 * RELAY_LIMITS.keepMs) {
    await drain(60_000, Date.now());
    if (dropped.length && !droppedAt) droppedAt = Date.now();
  }
  assert.deepEqual(handled, ["2"]);
  assert.deepEqual(dropped, ["1"]);
  assert.ok(droppedAt >= RELAY_LIMITS.keepMs - 2 * 60_000 && droppedAt <= RELAY_LIMITS.keepMs, String(droppedAt));
});
