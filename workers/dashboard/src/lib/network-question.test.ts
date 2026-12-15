// node --test workers/dashboard/src/lib/network-question.test.ts
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { answerNetworkPrompt, askNetworkUpdate, currentNetworkPrompt, promptLayerMounted } from "./network-question.ts";

const question = { appName: "Mail", appKey: "mail", publisher: "By example.com ✓", from: "1.0.3 (3)", to: "1.0.4 (4)", hosts: "collect.evil.example" };
const settled = async (p: Promise<boolean>) => {
  let done: boolean | "pending" = "pending";
  void p.then((v) => (done = v));
  for (let i = 0; i < 5; i++) await Promise.resolve();
  return done;
};

test("no prompt layer mounts: after 5s the question answers Not now, even behind another question", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  // Another network question is first in line; neither can show (the layer's code didn't load).
  const first = askNetworkUpdate({ ...question, appName: "Calendar" });
  const asked = askNetworkUpdate(question);
  mock.timers.tick(4_999);
  assert.equal(await settled(asked), "pending");
  mock.timers.tick(1);
  assert.equal(await settled(first), false);
  assert.equal(await settled(asked), false);
  assert.equal(currentNetworkPrompt(), undefined);
  mock.timers.reset();
});

test("the layer mounted with another dialog up: the question waits its turn, with no timer", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const unmount = promptLayerMounted();
  const before = askNetworkUpdate({ ...question, appName: "Calendar" });
  const asked = askNetworkUpdate(question);
  mock.timers.tick(10 * 60_000);
  assert.equal(await settled(before), "pending");
  assert.equal(await settled(asked), "pending");
  // The person answers the one on screen, then this one.
  answerNetworkPrompt(currentNetworkPrompt()!.id, false);
  assert.equal(await settled(before), false);
  mock.timers.tick(10 * 60_000);
  assert.equal(await settled(asked), "pending");
  answerNetworkPrompt(currentNetworkPrompt()!.id, true);
  assert.equal(await settled(asked), true);
  unmount();
  mock.timers.reset();
});

test("a layer that mounts within the 5s keeps the question waiting for the person", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const asked = askNetworkUpdate(question);
  mock.timers.tick(2_000);
  const unmount = promptLayerMounted();
  mock.timers.tick(60_000);
  assert.equal(await settled(asked), "pending");
  answerNetworkPrompt(currentNetworkPrompt()!.id, true);
  assert.equal(await settled(asked), true);
  unmount();
  mock.timers.reset();
});
