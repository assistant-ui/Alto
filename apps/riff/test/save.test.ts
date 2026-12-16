// node --test apps/riff/test/*.test.ts
// Two writers of one recording (one person on two devices, or two editors): the Web Lock that keeps one tab saving is
// per browser, so the file itself refuses a save made from a copy older than the one it has.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { durableStorage } from "../../../packages/host-kit/durable-sql.ts";
import type { SessionState } from "../shared/protocol.ts";
import { assemble, batches, diff, fromItems, type Items, toItems } from "../src/engine/file-state.ts";

// The backend's one import from workerd, as scripts/app-stub.mjs stands it in.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === "cloudflare:workers"
      ? { url: "data:text/javascript,export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }", shortCircuit: true }
      : next(specifier, context),
});
const { Recording } = await import("../backend/index.ts");

const state = (lines: number, runs: string[], word = "laptop"): SessionState => ({
  subjectsText: '{"subjects":[],"timeline":[]}',
  transcript: Array.from({ length: lines }, (_, i) => ({ id: `s${i}`, start: i, end: i + 1, speaker: 0, text: `${word} ${i}` })),
  partial: null,
  runs: runs.map((id, n) => ({ id, n, startedAt: n, reason: "live", reasoning: "", edits: [], status: "done", calls: [] })),
  processed: lines,
  updaterModel: "claude-haiku-5-5",
  failing: null,
});

function recording() {
  return new Recording({ storage: durableStorage(new DatabaseSync(":memory:")) } as never, { appos: { identity: { roles: ["owner"] } } });
}
type File = ReturnType<typeof recording>;

/** What a page reads: the revision, and the items at it (store.ts's load). */
function read(file: File): { rev: number; items: Items } {
  const { rev, lines, runs } = file.read();
  return { rev, items: assemble(file.page(rev, null)!.parts, lines, runs) };
}

/** A page's save of `next`, made from its copy `from` at revision `base`, in batches of at most `max` bytes. */
function save(file: File, base: number, from: Items | undefined, next: SessionState, max?: number) {
  const sends = batches(diff(from, toItems(next)), max);
  const version = crypto.randomUUID();
  return sends.map((batch, b) => () => file.save(version, b, sends.length, batch, 1, base));
}
const all = (sends: (() => unknown)[]) => sends.map((send) => send()).at(-1);

test("a save made from an older copy is refused, and the newer lines and runs stay", () => {
  const file = recording();
  all(save(file, 0, undefined, state(80, ["r1"])));
  // The laptop and the phone both read it at 80 lines.
  const laptop = read(file);
  const phone = read(file);
  // The laptop records on to 120 lines and a second run.
  assert.deepEqual(all(save(file, laptop.rev, laptop.items, state(120, ["r1", "r2"]))), { rev: 2 });
  // The phone, still at 80 lines, hears a line and runs the updater: lines 81 and runs r1, r3 from its copy.
  const edit = save(file, phone.rev, phone.items, state(81, ["r1", "r3"], "phone"));
  assert.throws(() => all(edit), /changed since this page read it\. Reload it/);
  // A page that sends no revision (a build from before it did) is refused the same way.
  assert.throws(() => file.save(crypto.randomUUID(), 0, 1, [{ t: "lines", n: 0 }], 1, undefined), /Reload it/);

  const now = read(file);
  assert.equal(now.rev, 2);
  assert.deepEqual(fromItems(now.items), state(120, ["r1", "r2"]));
  // Read again, the phone's copy is the laptop's, and its save from it lands.
  assert.deepEqual(all(save(file, now.rev, now.items, state(121, ["r1", "r2", "r3"]))), { rev: 3 });
  assert.deepEqual(fromItems(read(file).items), state(121, ["r1", "r2", "r3"]));
});

test("a save whose first batches went before another save landed is refused, and so is sending it again", () => {
  const file = recording();
  all(save(file, 0, undefined, state(80, ["r1"])));
  const laptop = read(file);
  const phone = read(file);
  // The phone's save takes several requests; its first goes, then the laptop's save lands.
  const edit = save(file, phone.rev, phone.items, state(81, ["r1", "r3"], "phone"), 400);
  assert.ok(edit.length > 1);
  assert.equal(edit[0]!(), null);
  all(save(file, laptop.rev, laptop.items, state(120, ["r1", "r2"])));
  assert.throws(() => all(edit.slice(1)), /Reload it/);
  // The page's next save is made from the same copy (it saved nothing since): refused again, nothing of it applied.
  assert.throws(() => all(save(file, phone.rev, phone.items, state(81, ["r1", "r3"], "phone"), 400)), /Reload it/);
  assert.deepEqual(fromItems(read(file).items), state(120, ["r1", "r2"]));
});
