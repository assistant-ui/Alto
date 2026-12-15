// node --test workers/dashboard/src/lib/connections-add-limit.test.ts
// appos.connections.add has the cloud probe the address the app chose, then queues appOS's dialog
// (connections-account.ts requestConnection). An app that loops add is refused "rate-limited" by mayAct, as the
// shell's other dialogs are, before either. sandbox.ts doesn't load under node, so this reads its add branch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("connections.add counts against mayAct before the cloud probe and the dialog", () => {
  const source = readFileSync(new URL("./sandbox.ts", import.meta.url), "utf8");
  const handler = source.indexOf('case "appos:connections": {');
  const start = source.indexOf('} else if (op === "add") {', handler);
  assert.ok(handler > 0 && start > handler, "sandbox.ts's appos:connections handler has an add branch");
  const branch = source.slice(start, source.indexOf("} else if (op ===", start + 1));
  const probe = branch.indexOf("requestConnection(");
  const limit = branch.search(/if \(!mayAct\([\w.]+\)\) throw new ConnectionError\("rate-limited", RATE_LIMITED\)/);
  assert.ok(probe > 0, "the add branch calls requestConnection");
  assert.ok(limit > 0, "the add branch refuses with mayAct's rate-limited and its message");
  assert.ok(limit < probe, "the refusal comes before requestConnection, which probes and asks");
});
