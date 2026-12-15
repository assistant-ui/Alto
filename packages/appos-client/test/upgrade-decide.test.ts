// The owner's Approve and Deny on a newer build (explain() and LiveWorker.info() in src/index.ts): when the host refuses
// the decision, a sheet stays on screen with its words, and Try again when the app's identity couldn't be checked.
// Run: node --experimental-transform-types --test packages/appos-client/test/upgrade-decide.test.ts
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { backend, CloudError, explain, LiveWorker } from "../src/index.ts";

// Just enough of a page for the SDK's sheets: an element tree, with the sheet's heading, text and row in its shadow root.
interface El {
  textContent: string;
  className: string;
  disabled: boolean;
  onclick: (() => Promise<void>) | null;
  children: El[];
  parts: Record<string, El>;
  setAttribute(): void;
  append(...c: El[]): void;
  remove(): void;
  attachShadow(): { innerHTML: string; querySelector(s: string): El | undefined };
}
function el(): El {
  const e: El = {
    textContent: "",
    className: "",
    disabled: false,
    onclick: null,
    children: [],
    parts: {},
    setAttribute() {},
    append: (...c) => void e.children.push(...c),
    remove: () => void (body.children = body.children.filter((x) => x !== e)),
    attachShadow: () => {
      e.parts = { h2: el(), p: el(), ".row": el() };
      return { innerHTML: "", querySelector: (s) => e.parts[s] };
    },
  };
  return e;
}
const body = el();
let reloads = 0;
Object.assign(globalThis, { document: { createElement: el, body }, location: { reload: () => void reloads++ } });

/** The sheet on screen, if any: its heading, text and buttons. */
function sheet() {
  assert.ok(body.children.length <= 1, "one sheet at a time");
  const host = body.children[0];
  if (!host) return undefined;
  const buttons = host.parts[".row"]!.children;
  return { title: host.parts.h2!.textContent, text: host.parts.p!.textContent, buttons: buttons.map((b) => b.textContent) };
}
async function click(label: string) {
  const b = body.children[0]?.parts[".row"]!.children.find((x) => x.textContent === label);
  assert.ok(b, `a ${label} button`);
  await b.onclick!();
}

/** backend.fetch answers each call with the next of `answers`; the calls it took. */
function answer(...answers: [number, unknown][]) {
  const calls: { path: string; body: unknown }[] = [];
  backend.fetch = async (input: string | Request, init: RequestInit = {}) => {
    calls.push({ path: String(input), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, json] = answers.shift() ?? assert.fail(`an unexpected call to ${String(input)}`);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  };
  return calls;
}

const FILE = "/actor/cloud-Board-abc";
const pending = (path = FILE) =>
  explain(new CloudError("upgrade-pending", "", 409, { canApprove: true, running: "1.0.0", requested: "1.1.0" }), path);

beforeEach(() => {
  body.children = [];
  reloads = 0;
});

test("an approval the host can't check yet says so and offers Try again, which reloads once it goes through", async () => {
  const offline = "The app's identity couldn't be checked just now; try again.";
  const calls = answer([503, { error: "identity-offline", message: offline }], [200, { upgraded: true, version: "1.1.0" }]);
  pending();
  assert.deepEqual(sheet()?.buttons, ["Not now", "Deny", "Approve"]);
  await click("Approve");
  assert.deepEqual(sheet(), { title: "Couldn't approve the update", text: offline, buttons: ["Not now", "Try again"] });
  assert.equal(reloads, 0);
  await click("Try again");
  assert.equal(sheet(), undefined);
  assert.equal(reloads, 1);
  assert.deepEqual(calls, [
    { path: `${FILE}/_upgrade`, body: { approve: true } },
    { path: `${FILE}/_upgrade`, body: { approve: true } },
  ]);
});

test("an approval the host refuses stays on screen with its words", async () => {
  const refused = "That version can't run here: its keys or version don't follow from the running one.";
  answer([409, { error: "upgrade-refused", message: refused }]);
  pending();
  await click("Approve");
  assert.deepEqual(sheet(), { title: "Couldn't approve the update", text: refused, buttons: ["OK"] });
  assert.equal(reloads, 0);
  await click("OK");
  assert.equal(sheet(), undefined);
});

test("info()'s Deny that the host refuses says why", async () => {
  answer(
    [200, { roles: ["owner"], isOwner: true, running: { version: "1.0.0", hash: "a" }, pending: { version: "1.1.0", hash: "b", by: "u", denied: false } }],
    [404, { error: "none", message: "No update is waiting." }],
  );
  await new LiveWorker("cloud-Board-abc").info();
  assert.deepEqual(sheet()?.buttons, ["Deny", "Approve"]);
  await click("Deny");
  assert.deepEqual(sheet(), { title: "Couldn't deny the update", text: "No update is waiting.", buttons: ["OK"] });
});

test("a refusal explain() has a sheet for (signed out) keeps that sheet", async () => {
  answer([401, { error: "signed-out", message: "Sign in to appOS Cloud first." }]);
  pending();
  await click("Approve");
  assert.deepEqual(sheet(), { title: "Sign in to continue", text: "Sign in to appOS Cloud to use this app's shared data.", buttons: ["Not now", "Sign in to appOS Cloud"] });
});
