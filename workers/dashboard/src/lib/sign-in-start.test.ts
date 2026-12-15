// node --test workers/dashboard/src/lib/sign-in-start.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostSignIn } from "./sign-in-start.ts";

const SHELL = "https://appos.example";
const DID = "did:web:simonfarshid.com:apps:mail";
const start = (origin: string, did = DID, q = "flow=f.abc") => `${origin}/dbcr/${did}/start?${q}`;

test("a sign-in starts only on the host of the file the app opened", () => {
  // A cloud file, one on this device, or none: the shell's own origin.
  for (const actor of ["cloud-Mailbox-k1", undefined]) assert.ok(hostSignIn(start(SHELL), DID, actor, SHELL));
  // A file on a connected host: that host.
  assert.ok(hostSignIn(start("https://home.simonfarshid.com"), DID, "home.simonfarshid.com-Mailbox-k1", SHELL));
});

test("DBCR is host-only: a callback on another origin is refused, the shell's own and a relay's included", () => {
  const onHome = "home.simonfarshid.com-Mailbox-k1";
  // The file is on home.simonfarshid.com: the code must come back there, not to the shell's host.
  assert.equal(hostSignIn(start(SHELL), DID, onHome, SHELL), undefined);
  // A DBCR relay's start (the removed appos.relay's), for a file anywhere.
  const relay = `https://abc.relay.auiusercontent.com/start?${new URLSearchParams({ did: DID, authorize: "https://accounts.google.com/o/oauth2/v2/auth" })}`;
  for (const actor of [onHome, "cloud-Mailbox-k1", undefined]) assert.equal(hostSignIn(relay, DID, actor, SHELL), undefined);
  // A provider's page directly: the shell never takes the tab there.
  assert.equal(hostSignIn("https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fevil.example%2Fcb", DID, onHome, SHELL), undefined);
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
