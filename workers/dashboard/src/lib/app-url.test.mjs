// node --test workers/dashboard/src/lib/app-url.test.mjs
// The shell owns an app's history (inject.ts appos:own-history): each step records the app's page, so Back and
// Forward take the app there, or open it there once a hibernated tab's frame is gone (appOS#932). The app's root
// is the bare file URL, which alone means "whatever page it shows": only the recorded step tells them apart.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createServer } from "vite";

let vite;
let m;
before(async () => {
  vite = await createServer({ configFile: false, logLevel: "silent", server: { middlewareMode: true, hmr: false } });
  m = await vite.ssrLoadModule(new URL("./app-url.ts", import.meta.url).pathname);
});
after(() => vite?.close());

const at = (url, state) => {
  const u = new URL(url, "https://appos.invalid");
  return { pathname: u.pathname, search: u.search, hash: u.hash, state };
};
const step = (id, path, state = null) => ({ appPage: { id, path, state } });

test("Back through a tab's pages: each step names its page, the root included", () => {
  // The steps showInUrl makes as the app goes / -> /one -> /two (the root's URL is the bare file URL).
  const steps = [at("/apps/a", step("a", "/")), at("/apps/a/one", step("a", "/one", { idx: 1 })), at("/apps/a/two", step("a", "/two", { idx: 2 }))];
  assert.deepEqual(steps.map((s) => m.pageAt("a", s)), [
    { path: "/", state: null },
    { path: "/one", state: { idx: 1 } },
    { path: "/two", state: { idx: 2 } },
  ]);
});

test("a step with no record falls back to its URL; the bare file URL names no page", () => {
  assert.deepEqual(m.pageAt("a", at("/apps/a/one?q=1#h", null)), { path: "/one?q=1#h", state: null });
  assert.equal(m.pageAt("a", at("/apps/a", null)), undefined);
  // The shell's own side param is not the app's.
  assert.equal(m.pageAt("a", at("/apps/a?side=b", { usr: 1 })), undefined);
});

test("a step another file recorded, or a path the sandbox refuses, is not this app's page", () => {
  assert.equal(m.pageStep(step("b", "/one"), "a"), undefined);
  assert.equal(m.pageStep(step("a", "//evil.example/x"), "a"), undefined);
  assert.equal(m.pageStep(step("a", "/__appos/boot"), "a"), undefined);
  assert.equal(m.pageStep({ appPage: "nope" }, "a"), undefined);
  assert.equal(m.pageStep(null, "a"), undefined);
  // Then the URL decides.
  assert.deepEqual(m.pageAt("a", at("/apps/a/two", step("b", "/one"))), { path: "/two", state: null });
});

test("a recorded step drops appOS's launch fragments", () => {
  assert.deepEqual(m.pageStep(step("a", "/one#appos-data=x"), "a"), { id: "a", path: "/one", state: null });
});

test("Back over a step that changed only the app's state, or dropped a hash, still moves the app", () => {
  // The app pushed /one with a modal open ({ modal: true }); Back is /one as it was.
  const now = { path: "/one", state: { modal: true } };
  assert.deepEqual(m.moveFor("a", at("/apps/a/one", step("a", "/one", { idx: 1 })), now), { path: "/one", state: { idx: 1 } });
  // From /one#x back to /one.
  assert.deepEqual(m.moveFor("a", at("/apps/a/one", step("a", "/one")), { path: "/one#x", state: null }), { path: "/one", state: null });
});

test("a step the app is on already moves nothing; one that names no page leaves it to the URL", () => {
  assert.equal(m.moveFor("a", at("/apps/a/one", step("a", "/one", { idx: 1 })), { path: "/one", state: { idx: 1 } }), null);
  // A link to the page the app shows (no recorded step): its state is not the step's to say.
  assert.equal(m.moveFor("a", at("/apps/a/one", null), { path: "/one", state: { idx: 1 } }), null);
  assert.deepEqual(m.moveFor("a", at("/apps/a/two", null), { path: "/one", state: null }), { path: "/two", state: null });
  assert.equal(m.moveFor("a", at("/apps/a", null), { path: "/one", state: null }), undefined);
});
