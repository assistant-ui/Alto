// node --test packages/appos-client/test/parent-origin.test.ts
// The SDK talks only to the parent appOS's agent checked (workers/sandbox/src/inject.ts). On a page appOS served whose
// agent didn't run, the page framing it is never taken for the shell.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { NO_CHECKED_PARENT, parentOrigin } from "../src/parent-origin.ts";

const g = globalThis as Record<string, unknown>;
afterEach(() => {
  delete g.window;
  delete g.document;
  delete g.location;
});

/** A frame on https://app.example whose parent is on `parent`, with the agent's script element or not and its word or not. */
function frame(o: { parent: string; marked: boolean; checked?: string }) {
  const location = { origin: "https://app.example", ancestorOrigins: [o.parent] };
  const parent = {
    get location(): { origin: string } {
      if (o.parent === location.origin) return { origin: o.parent };
      throw new Error("SecurityError");
    },
  };
  const win: Record<string, unknown> = { parent };
  if (o.checked) win["appos:parent"] = o.checked;
  g.window = win;
  g.location = location;
  g.document = { referrer: "", querySelector: (s: string) => (o.marked && s === "script[data-appos-agent]" ? {} : null) };
}

test("the agent's word is the parent", () => {
  frame({ parent: "https://evil.example", marked: true, checked: "https://appos.example" });
  assert.equal(parentOrigin(), "https://appos.example");
});

test("appOS served the page and its agent didn't run: no parent is the shell", () => {
  frame({ parent: "https://evil.example", marked: true });
  assert.equal(parentOrigin(), NO_CHECKED_PARENT);
  // No message's origin is that, not even an opaque one's ("null").
  assert.notEqual(NO_CHECKED_PARENT, "null");
  assert.ok(!/^https?:/.test(NO_CHECKED_PARENT));
});

test("the app's own frame (same origin, where the agent stands aside)", () => {
  frame({ parent: "https://app.example", marked: true });
  assert.equal(parentOrigin(), "https://app.example");
});

test("a page appOS didn't serve (a dev server): what the browser says framed it", () => {
  frame({ parent: "http://localhost:5173", marked: false });
  assert.equal(parentOrigin(), "http://localhost:5173");
});

test("the top: none", () => {
  frame({ parent: "https://x.example", marked: true });
  (g.window as Record<string, unknown>).parent = g.window;
  assert.equal(parentOrigin(), undefined);
});
