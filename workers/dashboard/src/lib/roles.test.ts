// node --test workers/dashboard/src/lib/roles.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { listedHolders, mayHoldRole, ROLE_APPS } from "./roles.ts";

const gateway = ROLE_APPS["ai-gateway"][0]!;
const other = "did:web:appos.assistant-ui.workers.dev:mint:someone:gateway";

test("only the apps ROLE_APPS lists may hold a role", () => {
  assert.equal(mayHoldRole("ai-gateway", gateway), true);
  assert.equal(mayHoldRole("ai-gateway", other), false);
  assert.equal(mayHoldRole("ai-gateway", `${gateway}:x`), false);
});

test("a stored holder appOS doesn't list reads as unset", () => {
  assert.deepEqual(listedHolders({ "ai-gateway": gateway }), { "ai-gateway": gateway });
  assert.deepEqual(listedHolders({ "ai-gateway": other }), {});
  assert.deepEqual(listedHolders({ "ai-gateway": gateway, "not-a-role": gateway }), { "ai-gateway": gateway });
  assert.deepEqual(listedHolders(undefined), {});
});
