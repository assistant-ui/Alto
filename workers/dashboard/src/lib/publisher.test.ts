// node --test workers/dashboard/src/lib/publisher.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { authorLine, publisherLabel } from "./publisher.ts";

const did = "did:web:simonfarshid.com";
const identity = (verifiedAt: number) => ({ id: did, method: "web" as const, signers: ["k"], keys: ["k"], verifiedAt });

test("a ✓ only for a DID check that holds", () => {
  assert.equal(authorLine({ bundleId: did, trust: { identity: identity(Date.now() - 1000) } }), "By simonfarshid.com ✓");
  const report = (verifiedAt: number) => ({ origin: "", hash: "", primaryPath: "", identity: { id: did, method: "web" as const, verifiedAt, signers: [] } });
  assert.equal(authorLine({ bundleId: did, sandbox: report(Date.now() - 1000) }), "By simonfarshid.com ✓");
  assert.equal(authorLine({ bundleId: did, verifiedId: did }), "By simonfarshid.com ✓");
  assert.equal(authorLine({ bundleId: did }), "By simonfarshid.com, not verified");
  // A read too old to open offline on proves nothing now.
  assert.equal(authorLine({ bundleId: did, trust: { identity: identity(Date.now() - 30 * 24 * 3600_000) } }), "By simonfarshid.com, not verified");
  // A kept sandbox report and a kept read, both too old: no ✓ until the next open checks again.
  const stale = Date.now() - 30 * 24 * 3600_000;
  assert.equal(authorLine({ bundleId: did, sandbox: report(1) }), "By simonfarshid.com, not verified");
  assert.equal(authorLine({ bundleId: did, sandbox: report(stale), trust: { identity: identity(stale) } }), "By simonfarshid.com, not verified");
});

test("revoked or changed keys never get a ✓, even beside an earlier report", () => {
  const revoked = { bundleId: did, trust: { identity: identity(0) }, verifiedId: did };
  assert.equal(publisherLabel(revoked).verified, false);
  assert.equal(publisherLabel(revoked).text, "by simonfarshid.com: its keys changed, not verified");
  assert.equal(authorLine(revoked), "By simonfarshid.com: its keys changed, not verified");
});
