// node --test workers/dashboard/src/lib/moves-in.test.ts
// Which apps' device files the shell moves to a host (files.ts moveToHost): only a listed app, and only while the build
// installed here moves in what its frame kept. An older build would open the moved file empty.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MOVES_IN, movesIn } from "./moves-in.ts";

const DRAW = "did:web:simonfarshid.com:apps:draw";

test("Draw moves from its first build that moves its kept board in, not before", () => {
  const min = MOVES_IN.get(DRAW)!;
  assert.equal(movesIn({ bundleId: DRAW, build: min - 1 }), false);
  assert.equal(movesIn({ bundleId: DRAW, build: min }), true);
  assert.equal(movesIn({ bundleId: DRAW, build: min + 2 }), true);
});

test("an app installed before builds (no build number) stays on this device", () => {
  assert.equal(movesIn({ bundleId: DRAW }), false);
});

test("an app not on the list stays on this device at any build", () => {
  assert.equal(movesIn({ bundleId: "did:web:example.com:apps:other", build: 1_000 }), false);
});

test("every listed app has a build to meet", () => {
  for (const [did, min] of MOVES_IN) assert.ok(Number.isInteger(min) && min > 0, did);
});
