// node --test workers/dashboard/src/lib/file-fork.test.ts
// appos.files.fork: which copies of a file the shell offers the Files app and makes for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { forkPlan, forksOf, mayFork } from "./file-fork.ts";

const MAIL = { id: "a1", bundleId: "did:web:example.com:apps:mail", name: "Mail" };
const FORK = { id: "a2", bundleId: "did:key:z6MkFork", name: "Mail", heritage: [{ did: MAIL.bundleId, name: "Mail" }] };
// A fork of the fork: its last entry names the fork, not Mail.
const GRAND = { id: "a3", bundleId: "did:key:z6MkGrand", name: "Mail", heritage: [{ did: MAIL.bundleId }, { did: FORK.bundleId }] };
const OTHER = { id: "a4", bundleId: "did:key:z6MkOther", name: "Notes" };
const APPS = [MAIL, FORK, GRAND, OTHER];
const file = { title: "Plan", host: "cloud", liveWorker: "cloud-Box-abcdefghijklmnop", role: "owner", app: MAIL };

test("the forks offered for a file are the installed apps forked from its app", () => {
  assert.deepEqual(forksOf(MAIL, APPS), [FORK]);
  assert.deepEqual(forksOf(FORK, APPS), [GRAND]);
  assert.deepEqual(forksOf(OTHER, APPS), []);
  // An app that names itself is no fork of itself.
  assert.deepEqual(forksOf(MAIL, [{ ...MAIL, heritage: [{ did: MAIL.bundleId }] }]), []);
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
