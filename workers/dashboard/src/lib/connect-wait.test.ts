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
