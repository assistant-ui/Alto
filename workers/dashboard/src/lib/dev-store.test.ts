// node --test workers/dashboard/src/lib/dev-store.test.ts
// A draft stays off Home only while the app it was promoted to is installed: delete that app and it's a draft again.
import assert from "node:assert/strict";
import { test } from "node:test";

// dev-store listens on a BroadcastChannel for other tabs, which would keep this process alive.
Reflect.deleteProperty(globalThis, "BroadcastChannel");
const { promotedApp } = await import("./dev-store.ts");

test("a draft is promoted only while its installed app is there", () => {
  const draft = { promotedAppId: "app-1" };
  assert.equal(promotedApp(draft, new Set(["app-1"])), "app-1");
  assert.equal(promotedApp(draft, new Set()), undefined, "its installed app was deleted");
  assert.equal(promotedApp({}, new Set(["app-1"])), undefined, "never promoted");
});
