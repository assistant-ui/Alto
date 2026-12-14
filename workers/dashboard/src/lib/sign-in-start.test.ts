// node --test workers/dashboard/src/lib/sign-in-start.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostSignIn } from "./sign-in-start.ts";

const SHELL = "https://appos.example";
const DID = "did:web:simonfarshid.com:apps:mail";
const start = (origin: string, did = DID, q = "flow=f.abc") => `${origin}/dbcr/${did}/start?${q}`;

test("a sign-in starts on the shell's own host, or on the host of the file the app opened", () => {
  // A cloud file, one on this device, or none: the shell's own origin.
  for (const actor of ["cloud-Mailbox-k1", undefined]) assert.ok(hostSignIn(start(SHELL), DID, actor, SHELL));
  // A file on a connected host: that host.
  assert.ok(hostSignIn(start("https://home.simonfarshid.com"), DID, "home.simonfarshid.com-Mailbox-k1", SHELL));
});

test("a foreign origin, a crafted host and any other shape are refused", () => {
  const onHome = "home.simonfarshid.com-Mailbox-k1";
  // Not the file's host: another site, and a look-alike.
  assert.equal(hostSignIn(start("https://evil.example"), DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(start("https://home.simonfarshid.com.evil.example"), DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(start("http://home.simonfarshid.com"), DID, onHome, SHELL), undefined);
  // A cloud file can't send the tab to a host the app names.
  assert.equal(hostSignIn(start("https://home.simonfarshid.com"), DID, "cloud-Mailbox-k1", SHELL), undefined);
  // A crafted file id names its own host: still only that host, and only this app's start.
  assert.equal(hostSignIn(start("https://home.simonfarshid.com"), DID, "evil.example-Mailbox-k1", SHELL), undefined);
  assert.equal(hostSignIn(start("https://home.simonfarshid.com", "did:web:evil.example"), DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(start("https://home.simonfarshid.com", DID, "flow=f.abc&next=x"), DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(`${start("https://home.simonfarshid.com")}#x`, DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn("https://user:pw@home.simonfarshid.com/dbcr/" + DID + "/start?flow=f.abc", DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(`https://home.simonfarshid.com/dbcr/${DID}/callback?flow=f.abc`, DID, onHome, SHELL), undefined);
  assert.equal(hostSignIn(42, DID, onHome, SHELL), undefined);
});
