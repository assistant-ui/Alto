// node --test workers/dashboard/src/lib/shell-actions.test.ts
// The shell's dialog limit (shell-actions.ts mayAct), which appos.connections.add counts against before the cloud
// probes the app's address and appOS shows its dialog (sandbox.ts): an app that loops add is refused "rate-limited".
import assert from "node:assert/strict";
import { test } from "node:test";
import { mayAct, RATE_LIMITED } from "./shell-actions.ts";

test("an app gets 5 dialogs in 10 seconds; the 6th is refused until the window passes", () => {
  const t = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(mayAct("looping-app", t + i), true, `dialog ${i + 1}`);
  assert.equal(mayAct("looping-app", t + 5), false);
  assert.equal(mayAct("looping-app", t + 9_999), false);
  // Another app keeps its own count.
  assert.equal(mayAct("other-app", t + 5), true);
  // Ten seconds after the first, it has room again.
  assert.equal(mayAct("looping-app", t + 10_000), true);
  assert.match(RATE_LIMITED, /at most 5 every 10 seconds/);
});
