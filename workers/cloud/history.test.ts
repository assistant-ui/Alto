// node --test workers/cloud/history.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { shellOnlyCall } from "../dashboard/src/lib/shell-calls.ts";
import {
  DATA_SINCE,
  HISTORY_MS,
  MAX_POINTS,
  askedMoment,
  historyFrom,
  historyRefusal,
  pastRestoreRefusal,
  pastRestores,
  savePoint,
  saveRestore,
  savedPoints,
  updatePointDue,
  type HistoryKv,
  type HistoryPoint,
} from "./history.ts";

const kvOf = (): HistoryKv => {
  const m = new Map<string, unknown>();
  return { get: <T>(k: string) => structuredClone(m.get(k)) as T | undefined, put: (k, v) => void m.set(k, structuredClone(v)) };
};
const DAY = 86400_000;
const NOW = Date.UTC(2026, 11, 14, 12);
const SHELL = { shell: true as const };
const withHistory = (since = NOW - 2 * DAY) => {
  const kv = kvOf();
  kv.put(DATA_SINCE, since);
  return kv;
};
// Bookmarks as Cloudflare gave them (Dec 13): the first field is the timeline, one higher after each restore.
const BEFORE = "00000000-00000006-00005140-a3a46cd37607d264ce5a58ef7ce90e33";
const OLD_LINE = "00000000-00000008-00005140-4dce0ef8d6f79b0012bf11fc8e85a83d";
const RESTORED = "00000001-00000000-00005140-e6258e8bcb9f0058b687f571ffecdaa2";

test("only the owner, in appOS's own shell, reaches a file's history", () => {
  const kv = withHistory();
  assert.equal(historyRefusal({}, true, kv)?.error, "shell-only");
  assert.equal(historyRefusal({ shell: true, via: "cli" }, true, kv)?.error, "shell-only");
  assert.equal(historyRefusal({ shell: true, agent: { grant: "g" } }, true, kv)?.error, "shell-only");
  const editor = historyRefusal(SHELL, false, kv);
  assert.equal(editor?.error, "forbidden");
  assert.equal(editor?.status, 403);
  assert.equal(historyRefusal(SHELL, true, kv), undefined);
});

test("a file made before AppData has no history", () => {
  const refused = historyRefusal(SHELL, true, kvOf());
  assert.equal(refused?.error, "no-history");
  assert.equal(refused?.status, 409);
});

test("apps never call _history: it is the shell's alone, from a frame or an app's own token", () => {
  assert.equal(shellOnlyCall("/actor/cloud-Doc-1/_history", "GET"), true);
  assert.equal(shellOnlyCall("/actor/cloud-Doc-1/_history?x=1", "POST"), true);
  assert.equal(shellOnlyCall("/actor/cloud-Doc-1/_rpc", "POST"), false);
});

test("the history goes back to when the file's data got an AppData, at most 30 days", () => {
  assert.equal(historyFrom(withHistory(NOW - 2 * DAY), NOW), NOW - 2 * DAY);
  assert.equal(historyFrom(withHistory(NOW - 40 * DAY), NOW), NOW - HISTORY_MS);
});

test("saved moments: newest first, at most 50, none older than 30 days", () => {
  const kv = withHistory();
  savePoint(kv, NOW - 31 * DAY, { id: "old", at: NOW - 31 * DAY, kind: "update", version: "0.1.0", bookmark: BEFORE });
  for (let i = 0; i < MAX_POINTS + 5; i++) savePoint(kv, NOW, { id: `p${i}`, at: NOW - (60 - i) * 60_000, kind: "update", version: `1.0.${i}`, bookmark: BEFORE });
  const points = savedPoints(kv, NOW);
  assert.equal(points.length, MAX_POINTS);
  assert.equal(points[0]!.id, `p${MAX_POINTS + 4}`);
  assert.ok(!points.some((p) => p.id === "old"));
});

test("a moment older than 30 days leaves the history, and so does a restore", () => {
  const kv = withHistory(NOW - 40 * DAY);
  savePoint(kv, NOW - 31 * DAY, { id: "old", at: NOW - 31 * DAY, kind: "update", version: "0.1.0", bookmark: BEFORE });
  saveRestore(kv, NOW - 31 * DAY, { id: "r0", at: NOW - 31 * DAY, kind: "restore", bookmark: BEFORE }, RESTORED);
  savePoint(kv, NOW, { id: "new", at: NOW, kind: "update", version: "0.2.0", bookmark: RESTORED });
  assert.deepEqual(
    savedPoints(kv, NOW).map((p) => p.id),
    ["new"],
  );
  assert.deepEqual(pastRestores(kv, NOW), []);
});

test("an update saves one moment per version; again once a restore came after it", () => {
  const kv = withHistory();
  assert.equal(updatePointDue(kv, NOW, "1.1.0"), true);
  savePoint(kv, NOW, { id: "u1", at: NOW, kind: "update", version: "1.1.0", bookmark: BEFORE });
  // Its hook failed and runs again: still the one moment.
  assert.equal(updatePointDue(kv, NOW, "1.1.0"), false);
  assert.equal(updatePointDue(kv, NOW, "1.2.0"), true);
  // Restored back past the update: the hook runs again on that data, so the moment before it is saved again.
  saveRestore(kv, NOW + 1, { id: "r1", at: NOW + 1, kind: "restore", bookmark: OLD_LINE }, RESTORED);
  assert.equal(updatePointDue(kv, NOW + 1, "1.1.0"), true);
});

test("a restore asks for a saved moment or a time in range", () => {
  const from = NOW - 2 * DAY;
  const points: HistoryPoint[] = [{ id: "u1", at: NOW - DAY, kind: "update", version: "1.1.0", bookmark: BEFORE }];
  assert.deepEqual(askedMoment({ point: "u1" }, from, NOW, points), { point: points[0] });
  assert.equal((askedMoment({ point: "gone" }, from, NOW, points) as { error: string }).error, "no-point");
  assert.deepEqual(askedMoment({ at: NOW - DAY + 0.7 }, from, NOW, points), { at: NOW - DAY });
  for (const body of [null, {}, { at: "yesterday" }, { at: Number.NaN }, { at: Infinity }]) {
    assert.equal((askedMoment(body, from, NOW, points) as { error: string }).error, "bad-request");
  }
  const early = askedMoment({ at: from - 1 }, from, NOW, points) as { error: string; extra?: { from: number } };
  assert.equal(early.error, "out-of-range");
  assert.equal(early.extra?.from, from);
  assert.equal((askedMoment({ at: NOW + 1 }, from, NOW, points) as { error: string }).error, "out-of-range");
});

test("a time past a restore that lands on the old timeline is refused; before it, or on its timeline, isn't", () => {
  const kv = withHistory();
  const restoredAt = NOW - DAY;
  saveRestore(kv, restoredAt, { id: "r1", at: restoredAt, kind: "restore", bookmark: BEFORE }, RESTORED);
  const restores = pastRestores(kv, NOW);
  assert.deepEqual(restores, [{ at: restoredAt, after: RESTORED }]);
  // What Cloudflare answered for a time after the restore: the history the restore left.
  const refused = pastRestoreRefusal(OLD_LINE, restoredAt + 1000, restores);
  assert.equal(refused?.error, "after-restore");
  assert.deepEqual(refused?.extra, { restored: restoredAt });
  // A time before the restore was on that timeline anyway.
  assert.equal(pastRestoreRefusal(BEFORE, restoredAt - 1000, restores), undefined);
  assert.equal(pastRestoreRefusal(RESTORED, restoredAt + 1000, restores), undefined);
});

test("a restore saves the moment before it as Undo, newest first, and keeps earlier restores", () => {
  const kv = withHistory();
  saveRestore(kv, NOW - 2000, { id: "r1", at: NOW - 2000, kind: "restore", bookmark: BEFORE }, RESTORED);
  saveRestore(kv, NOW, { id: "r2", at: NOW, kind: "restore", bookmark: RESTORED }, "00000002-00000000-00005140-d7684f3cabf9fdfec1151d1e60d36b95");
  assert.deepEqual(
    savedPoints(kv, NOW).map((p) => p.id),
    ["r2", "r1"],
  );
  assert.deepEqual(
    pastRestores(kv, NOW).map((r) => r.at),
    [NOW - 2000, NOW],
  );
});
