// node --test workers/dashboard/src/lib/shell-actions.test.ts
// The shell's dialog limit (shell-actions.ts mayAct), which appos.connections.add counts against before the cloud
// probes the app's address and appOS shows its dialog (sandbox.ts): an app that loops add is refused "rate-limited".
import assert from "node:assert/strict";
import { test } from "node:test";
import { promptQueue, type Queued } from "./prompt-queue.ts";
import { addCancelled, answerAddPrompt, mayAct, mayAdd, RATE_LIMITED } from "./shell-actions.ts";

test("an app gets 5 dialogs in 10 seconds; the 6th is refused until the window passes", () => {
  const t = 1_000_000;
  for (let i = 0; i < 5; i++) assert.equal(mayAct("looping-app", t + i), true, `dialog ${i + 1}`);
  assert.equal(mayAct("looping-app", t + 5), false);
  assert.equal(mayAct("looping-app", t + 9_999), false);
  // Another app keeps its own count.
  assert.equal(mayAct("other-app", t + 5), true);
  // Ten seconds after the first, it has room again.
  assert.equal(mayAct("looping-app", t + 10_000), true);
  assert.match(RATE_LIMITED, /at most 5 every 10 seconds/);
});

test("after the person cancels an app's add dialog, its adds are refused for 10 minutes", () => {
  const t = 2_000_000;
  assert.equal(mayAdd("nagging-app", t), true);
  addCancelled("nagging-app", t);
  // Slower than the dialog limit notices, still refused.
  assert.equal(mayAdd("nagging-app", t + 5_000), false);
  assert.equal(mayAdd("nagging-app", t + 10 * 60_000 - 1), false);
  // Another app may still ask.
  assert.equal(mayAdd("polite-app", t + 5_000), true);
  // Ten minutes on, it may ask again.
  assert.equal(mayAdd("nagging-app", t + 10 * 60_000), true);
});

test("a cancel also refuses the app's dialogs already waiting behind it, unseen; another app's stay", async () => {
  // The connection dialogs' queue, answered as connections-account.ts answerConnectionPrompt does.
  type P = Queued<[{ id: string } | undefined | null]> & { target: { app: string } };
  const prompts = promptQueue<P>();
  const first = prompts.ask({ target: { app: "queue-app" } });
  const second = prompts.ask({ target: { app: "queue-app" } });
  const other = prompts.ask({ target: { app: "other-queue-app" } });
  const third = prompts.ask({ target: { app: "queue-app" } });
  answerAddPrompt(prompts, prompts.current()!.id, undefined);
  // sandbox.ts pauses the app's later asks.
  addCancelled("queue-app");
  assert.deepEqual(await first, [undefined]);
  assert.deepEqual(await second, [null]);
  assert.deepEqual(await third, [null]);
  // The other app's dialog shows next.
  assert.equal(prompts.current()?.target.app, "other-queue-app");
  assert.equal(prompts.queued().length, 1);
  assert.equal(mayAdd("queue-app"), false);
  answerAddPrompt(prompts, prompts.current()!.id, { id: "c1" });
  assert.deepEqual(await other, [{ id: "c1" }]);
});
