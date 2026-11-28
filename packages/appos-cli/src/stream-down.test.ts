// `board stream` when a board can't be reached: a refusal (507 storage-full, 401, 403) or a hang never ends its lane;
// it is tried again with backoff while the other boards' lanes go on, a line says it is down once it has been for a
// while, and another says when it is back.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Attached } from "./boards.js";
import { Refused } from "./client.js";
import { stream } from "./stream.js";

process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "board-down-"));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Start = { seq: number; head: number };
type Handlers = { onStart?: (s: Start) => void; onEvent: (e: unknown) => void };

/** A board whose lane answers what `answer` says on each try: a refusal, a hang, or a connection. */
function fake(prefix: string, answer: (n: number) => "refuse" | "hang" | "up", status = 507) {
  let tries = 0;
  const client = {
    identity: {},
    document: async () => ({ members: [], agents: [] }),
    command: async () => ({}),
    // As BoardClient.follow: a connection ends at its age (maxAgeMs) or at the signal.
    follow: async (_from: unknown, handlers: Handlers, signal: AbortSignal, maxAgeMs?: number) => {
      const n = tries++;
      const what = answer(n);
      if (what === "refuse") throw new Refused({ code: status === 507 ? "storage-full" : "forbidden", status, message: status === 507 ? "This live file is over its 64 MB storage quota." : "Not now." });
      if (what === "hang") return new Promise<void>(() => {}); // Never answers, never sees the signal.
      handlers.onStart?.({ seq: 1, head: 1 });
      await new Promise<void>((resolve) => {
        const aged = maxAgeMs ? setTimeout(resolve, maxAgeMs) : undefined;
        signal.addEventListener("abort", () => (clearTimeout(aged), resolve()), { once: true });
      });
    },
  };
  return { board: { prefix, entry: { url: `http://${prefix.toLowerCase()}.test` }, client } as unknown as Attached, tries: () => tries };
}

test("a refused board is tried again until it answers, says down then back, and the other board's lane never stops", async (t) => {
  let open = false;
  const full = fake("AUI", () => (open ? "up" : "refuse"));
  const fine = fake("LIFE", () => "up");
  const lines: { kind: string; board: string; text?: string }[] = [];
  const controller = new AbortController();
  t.after(() => controller.abort()); // A failed check still ends the stream.
  const done = stream([full.board, fine.board], { from: "now", signal: controller.signal, write: (l) => lines.push(JSON.parse(l)), retryMs: 5, beatMs: 60_000, maxAgeMs: 40, downMs: 120 });
  for (let i = 0; i < 100 && !lines.some((l) => l.kind === "down"); i++) await sleep(10);
  const down = lines.find((l) => l.kind === "down");
  assert.equal(down?.board, "AUI");
  assert.match(down!.text!, /507: This live file is over its 64 MB storage quota\..*still trying/);
  assert.ok(full.tries() > 2, "tried again with backoff");
  assert.ok(fine.tries() > 2, "LIFE's lane went on reconnecting meanwhile");
  assert.ok(!lines.some((l) => l.board === "LIFE"), "nothing said of LIFE");
  open = true;
  for (let i = 0; i < 100 && !lines.some((l) => l.kind === "back"); i++) await sleep(10);
  assert.deepEqual(
    lines.map((l) => `${l.kind} ${l.board}`),
    ["down AUI", "back AUI"],
  );
  controller.abort();
  assert.equal(await done, undefined);
});

test("a lane whose try hangs is given up on and tried again", async (t) => {
  const hangs = fake("AUI", (n) => (n === 0 ? "hang" : "up"));
  const controller = new AbortController();
  t.after(() => controller.abort()); // A failed check still ends the stream.
  const lines: { kind: string; text?: string }[] = [];
  const done = stream([hangs.board], { from: "now", signal: controller.signal, write: (l) => lines.push(JSON.parse(l)), retryMs: 5, beatMs: 60_000, maxAgeMs: 40, hungMs: 60, downMs: 30 });
  for (let i = 0; i < 100 && hangs.tries() < 2; i++) await sleep(10);
  assert.ok(hangs.tries() >= 2, "the hung try was given up and the lane tried again");
  controller.abort();
  assert.equal(await done, undefined, "a hung try never keeps the stream from ending");
});

test("--json never says down or back (its reader keeps its own watch)", async (t) => {
  const full = fake("AUI", () => "refuse");
  const lines: string[] = [];
  const controller = new AbortController();
  t.after(() => controller.abort()); // A failed check still ends the stream.
  const done = stream([full.board], { from: "now", json: true, signal: controller.signal, write: (l) => lines.push(l), retryMs: 5, maxAgeMs: 40, downMs: 30 });
  await sleep(150);
  controller.abort();
  await done;
  assert.ok(full.tries() > 2);
  assert.deepEqual(lines, []);
});

test("signed out or not allowed (401, 403) no longer ends a lane: it is tried again like any refusal", async (t) => {
  for (const status of [401, 403]) {
    let open = false;
    const refused = fake("AUI", () => (open ? "up" : "refuse"), status);
    const lines: { kind: string }[] = [];
    const controller = new AbortController();
    t.after(() => controller.abort());
    const done = stream([refused.board], { from: "now", signal: controller.signal, write: (l) => lines.push(JSON.parse(l)), retryMs: 5, beatMs: 60_000, maxAgeMs: 40, downMs: 60_000 });
    for (let i = 0; i < 100 && refused.tries() < 3; i++) await sleep(10);
    assert.ok(refused.tries() >= 3, `${status}: tried again`);
    open = true;
    const before = refused.tries();
    await sleep(100);
    assert.ok(refused.tries() > before, `${status}: connected and reconnecting at its age`);
    assert.ok(!lines.some((l) => l.kind === "stopped"), `${status}: never "stopped"`);
    controller.abort();
    await done;
  }
});
