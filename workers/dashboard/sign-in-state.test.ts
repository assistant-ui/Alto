// node --test workers/dashboard/sign-in-state.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { signInUnsure } from "./sign-in-state.ts";

const base = { session: null, refused: false, resolvedWithoutWebSession: false, hasTokenCookie: true };

test("unsure only when token cookies resolved to nothing and accounts didn't refuse them", () => {
  assert.equal(signInUnsure(base), true);
});

test("definite: a session, a refusal, no token cookies", () => {
  assert.equal(signInUnsure({ ...base, session: {} }), false);
  assert.equal(signInUnsure({ ...base, refused: true }), false);
  assert.equal(signInUnsure({ ...base, hasTokenCookie: false }), false);
});

test("a cookie holding a token with no web session (a CLI's device login) is definitely signed out, so its broker ends", () => {
  assert.equal(signInUnsure({ ...base, resolvedWithoutWebSession: true }), false);
});
