// node --test workers/dashboard/src/lib/network-question.test.ts
import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { answerNetworkPrompt, askNetworkUpdate, currentNetworkPrompt, networkPromptShown, promptTurns } from "./network-question.ts";

const question = { appName: "Mail", appKey: "mail", from: "1.0.3 (3)", to: "1.0.4 (4)", hosts: "collect.evil.example" };
const settled = async (p: Promise<boolean>) => {
  let done: boolean | "pending" = "pending";
  void p.then((v) => (done = v));
  for (let i = 0; i < 5; i++) await Promise.resolve();
  return done;
};

test("behind another dialog it waits with no timer; on its turn, unseen for 5s, it answers Not now", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  // Another kind's dialog (a permission prompt) is on screen.
  let other = true;
  const listeners = new Set<() => void>();
  promptTurns({ mine: () => !other, on: (fn) => (listeners.add(fn), () => listeners.delete(fn)) });
  const asked = askNetworkUpdate(question);
  mock.timers.tick(60_000);
  assert.equal(await settled(asked), "pending");
  assert.ok(currentNetworkPrompt());
  // The other is answered: the network question's turn, and its dialog never shows (its code didn't load).
  other = false;
  listeners.forEach((fn) => fn());
  mock.timers.tick(4_000);
  assert.equal(await settled(asked), "pending");
  mock.timers.tick(1_000);
  assert.equal(await settled(asked), false);
  mock.timers.reset();
});

test("a question back behind another before its 5s is up starts over", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let other = false;
  const listeners = new Set<() => void>();
  promptTurns({ mine: () => !other, on: (fn) => (listeners.add(fn), () => listeners.delete(fn)) });
  const asked = askNetworkUpdate(question);
  mock.timers.tick(4_000);
  other = true;
  listeners.forEach((fn) => fn());
  mock.timers.tick(30_000);
  assert.equal(await settled(asked), "pending");
  other = false;
  listeners.forEach((fn) => fn());
  mock.timers.tick(4_999);
  assert.equal(await settled(asked), "pending");
  mock.timers.tick(1);
  assert.equal(await settled(asked), false);
  mock.timers.reset();
});

test("shown on screen, it waits for the person's answer however long", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  promptTurns({ mine: () => true, on: () => () => {} });
  const asked = askNetworkUpdate(question);
  const p = currentNetworkPrompt()!;
  networkPromptShown(p.id);
  mock.timers.tick(10 * 60_000);
  assert.equal(await settled(asked), "pending");
  answerNetworkPrompt(p.id, true);
  assert.equal(await settled(asked), true);
  mock.timers.reset();
});
