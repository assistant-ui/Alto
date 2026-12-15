// node --test workers/cloud/fork.test.ts
// Who may fork a file (fork.ts), and into what: its owner, from appOS's own page; into its own app or a fork of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { forkAsk, forkCaller, forkTarget } from "./fork.ts";

const MAIL = "did:web:example.com:apps:mail";
const FORK = "did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK";

test("_fork is the owner's, from appOS's own page", () => {
  assert.equal(forkCaller("POST", { isOwner: true, shell: true }), undefined);
  assert.equal(forkCaller("GET", { isOwner: true, shell: true })?.status, 405);
  // An editor or a viewer sees only what the app shows them: a copy of the raw file would be more.
  assert.equal(forkCaller("POST", { isOwner: false, shell: true })?.code, "forbidden");
  // The app's own call (its page through the shell's port, or its DBAT token), a CLI and an agent: never.
  assert.equal(forkCaller("POST", { isOwner: true })?.code, "shell-only");
  assert.equal(forkCaller("POST", { isOwner: true, shell: true, via: "cli" })?.code, "shell-only");
  assert.equal(forkCaller("POST", { isOwner: true, shell: true, agent: { grant: "g" } })?.code, "shell-only");
});

test("a file is forked into its own app or an app that says it is its fork", () => {
  const backend = { main: "/backend.js", classes: ["Mailbox"] };
  assert.equal(forkTarget(MAIL, "Mailbox", { did: MAIL, backend }), undefined);
  assert.equal(forkTarget(MAIL, "Mailbox", { did: FORK, backend, heritage: [{ did: MAIL, name: "Mail" }] }), undefined);
  // A fork of a fork still names the first app.
  assert.equal(forkTarget(MAIL, "Mailbox", { did: FORK, backend, heritage: [{ did: MAIL }, { did: "did:key:other" }] }), undefined);
  assert.equal(forkTarget(MAIL, "Mailbox", { did: FORK, backend })?.code, "not-a-fork");
  assert.equal(forkTarget(MAIL, "Mailbox", { did: FORK, backend, heritage: [{ did: "did:web:example.com:apps:calendar" }] })?.code, "not-a-fork");
  assert.equal(forkTarget(MAIL, "Mailbox", { did: FORK, backend: { main: "/backend.js", classes: ["Notes"] }, heritage: [{ did: MAIL }] })?.code, "no-class");
});

test("the call's body", () => {
  assert.deepEqual(forkAsk(null), {});
  assert.deepEqual(forkAsk({ app: FORK, hash: "ab" }), { app: FORK, hash: "ab" });
  assert.deepEqual(forkAsk({ fork: "cloud-Mailbox-k" }), { fork: "cloud-Mailbox-k" });
  assert.equal(forkAsk({ app: 7 }), undefined);
  assert.equal(forkAsk([]), undefined);
});
