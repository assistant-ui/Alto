// node --test workers/dashboard/src/lib/file-fork.test.ts
// appos.files.fork: which copies of a file the shell offers the Files app and makes for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { forkPlan, forksOf, mayFork } from "./file-fork.ts";

const MAIL = { id: "a1", bundleId: "did:web:example.com:apps:mail", name: "Mail" };
// A fork the shell's Fork made here: its record names Mail, and this device holds its key.
const made = (did: string, of: string) => ({ bundleId: did, signedHere: did, source: { kind: "fork", of } });
const FORK = { id: "a2", name: "Mail", ...made("did:key:z6MkFork", MAIL.bundleId), heritage: [{ did: MAIL.bundleId, name: "Mail" }] };
// A fork of the fork: its last entry names the fork, not Mail.
const GRAND = { id: "a3", name: "Mail", ...made("did:key:z6MkGrand", FORK.bundleId), heritage: [{ did: MAIL.bundleId }, { did: FORK.bundleId }] };
const OTHER = { id: "a4", bundleId: "did:key:z6MkOther", name: "Notes" };
const APPS = [MAIL, FORK, GRAND, OTHER];
const file = { title: "Plan", host: "cloud", liveWorker: "cloud-Box-abcdefghijklmnop", role: "owner", app: MAIL };

test("the forks offered for a file are the installed apps forked from its app", () => {
  assert.deepEqual(forksOf(MAIL, APPS), [FORK]);
  assert.deepEqual(forksOf(FORK, APPS), [GRAND]);
  assert.deepEqual(forksOf(OTHER, APPS), []);
  // An app that names itself is no fork of itself.
  assert.deepEqual(forksOf(MAIL, [{ ...MAIL, ...made(MAIL.bundleId, MAIL.bundleId) }]), []);
  // A fork made before the shell kept `of`: Fork made it under this device's key, so the heritage Fork wrote counts.
  const early = { ...FORK, source: { kind: "fork" } };
  assert.deepEqual(forksOf(MAIL, [early]), [early]);
});

test("an app that only says it is a fork of Mail is never offered Mail's files", () => {
  const heritage = [{ did: MAIL.bundleId, name: "Mail" }];
  const claims = [
    // Someone else's signed .swbn, named Mail, whose heritage names Mail.
    { id: "x1", bundleId: "did:key:z6MkEvil", name: "Mail", source: { kind: "file" }, heritage },
    // The same from a URL or the App Store, under a verified did:web.
    { id: "x2", bundleId: "did:web:evil.example:apps:mail", name: "Mail", source: { kind: "url" }, heritage },
    // An unsigned .wbn this device signed on install: its key is here, but Fork didn't make it.
    { id: "x3", bundleId: "did:key:z6MkLocal", name: "Mail", signedHere: "did:key:z6MkLocal", source: { kind: "file" }, heritage },
    // A dev app or a push with the heritage.
    { id: "x4", bundleId: "did:key:z6MkDev", name: "Mail", signedHere: "did:key:z6MkDev", source: { kind: "dev" }, heritage },
    // A record that says fork, on a bundle this device holds no key of.
    { id: "x5", bundleId: "did:key:z6MkOther2", name: "Mail", source: { kind: "fork", of: MAIL.bundleId }, heritage },
    { id: "x6", bundleId: "did:key:z6MkOther3", name: "Mail", signedHere: "did:key:z6MkElse", source: { kind: "fork", of: MAIL.bundleId }, heritage },
    // No record of how it got here at all.
    { id: "x7", bundleId: "did:key:z6MkNone", name: "Mail", heritage },
  ];
  assert.deepEqual(forksOf(MAIL, claims), []);
  for (const c of claims) assert.equal((forkPlan(file, [MAIL, ...claims], c.bundleId) as { error: string }).error, "not-a-fork", c.id);
  // Beside the person's own fork, only that one is offered.
  assert.deepEqual(forksOf(MAIL, [...claims, FORK]), [FORK]);
  // A fork made here of another app, whose heritage was rewritten to name Mail, is still that other app's fork.
  const moved = { id: "x8", name: "Notes", ...made("did:key:z6MkMoved", OTHER.bundleId), heritage };
  assert.deepEqual(forksOf(MAIL, [moved]), []);
});

test("a duplicate and a copy into a fork are the owner's, for a file in the cloud", () => {
  assert.deepEqual(forkPlan(file, APPS, undefined), { liveWorker: file.liveWorker });
  assert.deepEqual(forkPlan(file, APPS, FORK.bundleId), { liveWorker: file.liveWorker, into: FORK });
  assert.equal(mayFork(file), true);
  for (const role of ["editor", "viewer", undefined]) {
    assert.equal((forkPlan({ ...file, role }, APPS, undefined) as { error: string }).error, "forbidden");
    assert.equal(mayFork({ ...file, role }), false);
  }
  for (const not of [{ host: "device", liveWorker: undefined }, { host: "nomos.example.com" }, { workspace: ["x"] }, { install: {} }]) {
    assert.equal((forkPlan({ ...file, ...not }, APPS, undefined) as { error: string }).error, "unsupported");
    assert.equal(mayFork({ ...file, ...not }), false);
  }
});

test("a file goes into no app that isn't an installed fork of its own", () => {
  // Another app, a fork of a fork, the app itself, an app that isn't installed, and no DID at all.
  for (const into of [OTHER.bundleId, GRAND.bundleId, MAIL.bundleId, "did:key:z6MkGone", "", null, 7]) {
    assert.equal((forkPlan(file, APPS, into) as { error: string }).error, "not-a-fork", String(into));
  }
  // The fork must be on this device: heritage alone, of an app not installed, offers nothing.
  assert.equal((forkPlan(file, [MAIL, OTHER], FORK.bundleId) as { error: string }).error, "not-a-fork");
});
