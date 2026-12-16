// Streamed answers, end to end: Draw's board over Statewire's own HTTP transport (SSE at /sw/stream, frames at
// /sw/frames), each request through appOS's shell client, as appos-statewire's cloudTransport sends it.
import assert from "node:assert/strict";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { sha256 } from "../src/dpop.ts";
import { type HostedApp, parseLiveWorkerId } from "../src/kit.ts";
import { openStore } from "../src/store.ts";
import { type Host, type Shell, type Signed, type SignedIn, call, newKey, signIn, signed, startHost, startShell } from "./helpers.ts";

interface Stroke {
  id: string;
  color: string;
  size: number;
  points: number[];
  by?: string;
}
interface BoardState {
  strokes: Stroke[];
  live: Record<string, Stroke>;
}
type BoardCommands = { commit(stroke: Stroke): void };

const CALL_MS = 2_000;

let host: Host;
let shell: Shell;
let me: SignedIn;
let draw: Signed;
let probe: Signed;
const opened: StatewireClient<BoardState | undefined, BoardCommands>[] = [];

before(async () => {
  host = await startHost({ limits: { callMs: CALL_MS } });
  shell = await startShell();
  me = await signIn(host, shell);
  draw = await signed(await newKey(), "draw", "Board", 1);
  probe = await signed(await newKey(), "probe", "Probe", 1);
});
after(async () => {
  for (const c of opened) c.dispose();
  await host?.close();
  await shell?.close();
});

/** A page's Statewire client on a board, its requests sent through `s`'s host client. */
function board(s: SignedIn, app: HostedApp, id: string) {
  const ref = parseLiveWorkerId(id)!;
  const through: typeof fetch = async (input, init = {}) => {
    const body = init.body == null ? undefined : await new Response(init.body).arrayBuffer();
    return s.client.fetch(app, ref, {
      method: init.method ?? "GET",
      path: String(input),
      headers: new Headers(init.headers),
      ...(body ? { body } : {}),
      ...(init.signal ? { signal: init.signal } : {}),
    });
  };
  const client = new StatewireClient<BoardState | undefined, BoardCommands>({
    transport: StatewireHttp<BoardState, BoardCommands>({ url: "/sw", fetch: through }),
  });
  opened.push(client);
  return client;
}

const stroke = (id: string): Stroke => ({ id, color: "#111111", size: 0.009, points: [0.1, 0.1, 0.4, 0.3] });

test("Draw's board streams: a stroke one page commits reaches another page's open stream, past callMs", async () => {
  const { id } = await me.client.create(draw.app, "Board");
  const a = board(me, draw.app, id);
  const b = board(me, draw.app, id);
  assert.deepEqual(await a.until(), { strokes: [], live: {} });
  await b.until();
  // Both streams stay open longer than one call may take: a call ends at its answer's head.
  await delay(CALL_MS + 500);
  await a.commands.commit(stroke("s1"));
  const seen = await b.until((s) => s.strokes.length > 0);
  assert.deepEqual(
    seen.strokes.map((s) => s.id),
    ["s1"],
  );
  assert.equal(b.connection.status, "connected");
});

test("a shell signed in after a file's box started reaches its stream", async () => {
  const { id } = await me.client.create(draw.app, "Board");
  await board(me, draw.app, id).until();
  const other = await startShell("Other");
  try {
    const them = await signIn(host, other);
    const c = board(them, draw.app, id);
    assert.deepEqual(await c.until(), { strokes: [], live: {} });
  } finally {
    await other.close();
  }
});

test("a device signed out while its answer streams gets none of it after: the stream ends in an error", async () => {
  const laptop = await startShell("Laptop");
  try {
    const them = await signIn(host, laptop);
    const { id } = await them.client.create(probe.app, "Probe");
    const reader = (await call(them, probe.app, id, "/drip")).body!.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), "drip\n");
    // As `apposd revoke` does it, from a process of its own.
    const store = openStore(join(host.dataDir, "apposd.sqlite"));
    assert.ok(store.revokeToken(await sha256(them.token)));
    store.close();
    await assert.rejects(async () => {
      for (let i = 0; i < 50; i++) if ((await reader.read()).done) return;
    });
  } finally {
    await laptop.close();
  }
});
