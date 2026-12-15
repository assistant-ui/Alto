// node --test workers/dashboard/src/lib/connect-wait.test.ts
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { wordAfterSignIn } from "./connect-wait.ts";

test("a slow sign-in isn't cut short: the wait for the broker starts once the window is back", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    let back!: (ok: boolean) => void;
    const signedIn = new Promise<boolean>((done) => (back = done));
    const heard: { said?: (w: string) => void } = {};
    const result = wordAfterSignIn<string>(signedIn, (done) => (heard.said = done), 20_000);
    // Five minutes on the host's sign-in page: nothing times out, nothing listens yet.
    mock.timers.tick(5 * 60_000);
    assert.equal(heard.said, undefined);
    back(true);
    await signedIn;
    await Promise.resolve();
    assert.ok(heard.said);
    mock.timers.tick(3_000);
    (heard.said as (w: string) => void)("ready");
    assert.equal(await result, "ready");
  } finally {
    mock.timers.reset();
  }
});

test("a broker that says nothing after the window is back times out; a closed window says so at once", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const silent = wordAfterSignIn<string>(Promise.resolve(true), () => {}, 20_000);
    await Promise.resolve();
    await Promise.resolve();
    mock.timers.tick(20_000);
    assert.equal(await silent, "timeout");
    let listened = false;
    assert.equal(await wordAfterSignIn<string>(Promise.resolve(false), () => (listened = true), 20_000), "closed");
    assert.equal(listened, false);
  } finally {
    mock.timers.reset();
  }
});

test("Continue, then Back: the page shown again from the cache settles the connect; a page that left never does", async () => {
  const { stillHere } = await import("./connect-wait.ts");
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const win = new EventTarget();
    let settled = false;
    void stillHere(win, 10_000).then(() => (settled = true));
    // A plain pageshow (not from the cache) is the first load's: not a return.
    win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: false }));
    await Promise.resolve();
    assert.equal(settled, false);
    win.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
    await Promise.resolve();
    assert.equal(settled, true);
    // No sign-in page to go to: still here after the wait.
    let stayed = false;
    void stillHere(new EventTarget(), 10_000).then(() => (stayed = true));
    mock.timers.tick(10_000);
    await Promise.resolve();
    assert.equal(stayed, true);
  } finally {
    mock.timers.reset();
  }
});

test("the page kept for the return is good only lately, and only a path here", async () => {
  const { RETURN_MS, returnFrom, returnNote } = await import("./connect-wait.ts");
  const now = 1_000_000_000;
  assert.equal(returnFrom(returnNote("/apps/x?f=1#a", now), now + 60_000), "/apps/x?f=1#a");
  assert.equal(returnFrom(returnNote("/apps/x", now), now + RETURN_MS), undefined, "a stale one doesn't bounce Accounts away");
  assert.equal(returnFrom(returnNote("//evil.example/", now), now), undefined);
  assert.equal(returnFrom("/apps/x", now), undefined, "the old bare path isn't one");
  assert.equal(returnFrom(null, now), undefined);
  assert.equal(returnFrom(returnNote(undefined, now, "https://home.example.com"), now), undefined, "Add account with no file link stays in Accounts");
});

test("the host kept for the return is framed only lately, and only a web origin", async () => {
  const { RETURN_MS, hostFrom, returnFrom, returnNote } = await import("./connect-wait.ts");
  const now = 1_000_000_000;
  const note = returnNote("/home", now, "https://home.example.com");
  assert.equal(hostFrom(note, now + 60_000), "https://home.example.com");
  assert.equal(returnFrom(note, now + 60_000), "/home", "the page still comes back with it");
  assert.equal(hostFrom(note, now + RETURN_MS), undefined);
  assert.equal(hostFrom(returnNote("/home", now), now), undefined, "a note from before hosts were kept frames nothing");
  assert.equal(hostFrom(returnNote("/home", now, "http://home.example.com"), now), undefined, "http only on this machine");
  assert.equal(hostFrom(returnNote("/home", now, "https://home.example.com/x"), now), undefined);
  assert.equal(hostFrom(returnNote("/home", now, "http://localhost:8787"), now), "http://localhost:8787");
});

test("Add account goes on to the host's DBAT sign-in only where its metadata names one on its own origin", async () => {
  const { dbatSignInUrl } = await import("./connect-wait.ts");
  const host = "https://home.example.com";
  const id = "https://appos.example/oauth-client.json";
  const back = "https://appos.example/accounts";
  const meta = { issuer: host, dbat_signin_endpoint: `${host}/dbat/signin` };
  const to = new URL(dbatSignInUrl(meta, host, id, back)!);
  assert.equal(to.origin + to.pathname, `${host}/dbat/signin`);
  assert.equal(to.searchParams.get("client_id"), id);
  assert.equal(to.searchParams.get("redirect_uri"), back);
  assert.equal(dbatSignInUrl(undefined, host, id, back), undefined, "no metadata: nothing more to connect");
  assert.equal(dbatSignInUrl({ issuer: host }, host, id, back), undefined, "a host without DBAT");
  assert.equal(dbatSignInUrl({ ...meta, issuer: "https://other.example" }, host, id, back), undefined);
  assert.equal(dbatSignInUrl({ ...meta, dbat_signin_endpoint: "https://other.example/dbat/signin" }, host, id, back), undefined);
  assert.equal(dbatSignInUrl({ ...meta, dbat_signin_endpoint: "https://u:p@home.example.com/dbat/signin" }, host, id, back), undefined);
});
