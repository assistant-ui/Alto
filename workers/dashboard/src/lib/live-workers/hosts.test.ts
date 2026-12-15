// node --test workers/dashboard/src/lib/live-workers/hosts.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { onLocalNetwork, registerLiveWorkerHost, type LiveWorkerHost } from "./hosts.ts";
import { parseLiveWorkerId } from "./model.ts";

const host = (id: string, localNetwork: boolean): LiveWorkerHost => ({
  id,
  localNetwork,
  create: async () => ({ id: "" }),
  list: async () => [],
  files: async () => [],
  fetch: async () => new Response(),
});

test("an app gets the local network only for a saved host whose metadata says so, never from a file id's name", () => {
  const off = [registerLiveWorkerHost(host("home.example.com", true)), registerLiveWorkerHost(host("vps.example.com", false))];
  try {
    assert.equal(onLocalNetwork(parseLiveWorkerId("home.example.com-Mail-k1")?.host), true);
    assert.equal(onLocalNetwork(parseLiveWorkerId("vps.example.com-Mail-k1")?.host), false);
    // A crafted link: a local-looking host nobody connected here.
    for (const id of ["localhost-Board-x", "127.0.0.1:4510-Board-x", "192.168.1.1-Board-x", "nas.local-Board-x", "box.tail1.ts.net-Board-x"]) {
      assert.equal(onLocalNetwork(parseLiveWorkerId(id)?.host), false, id);
    }
    assert.equal(onLocalNetwork("cloud"), false);
    assert.equal(onLocalNetwork(undefined), false);
  } finally {
    off.forEach((f) => f());
  }
  assert.equal(onLocalNetwork("home.example.com"), false);
});
