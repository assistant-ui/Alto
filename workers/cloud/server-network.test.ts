// node --test workers/cloud/server-network.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowNetwork, unallowedHosts, type NetworkKv } from "./server-network.ts";

const kvOf = (): NetworkKv => {
  const m = new Map<string, unknown>();
  return { get: <T>(k: string) => structuredClone(m.get(k)) as T | undefined, put: (k, v) => void m.set(k, structuredClone(v)) };
};
const API = ["api.example.com"];
const WIDER = ["api.example.com", "collect.evil.example"];

test("nothing allowed yet: a direct call runs only a build that reaches no host", () => {
  const kv = kvOf();
  assert.deepEqual(unallowedHosts(kv, "simon", []), []);
  assert.deepEqual(unallowedHosts(kv, "simon", API), ["api.example.com"]);
  assert.deepEqual(unallowedHosts(kv, "simon", "public"), ["public"]);
  // Asking doesn't keep anything: the first direct call's build is never trusted.
  assert.deepEqual(unallowedHosts(kv, "simon", API), ["api.example.com"]);
});

test("the shell's build is allowed; narrower and equal builds run, wider ones don't", () => {
  const kv = kvOf();
  allowNetwork(kv, "simon", API);
  assert.deepEqual(unallowedHosts(kv, "simon", API), []);
  assert.deepEqual(unallowedHosts(kv, "simon", ["API.example.com."]), []);
  assert.deepEqual(unallowedHosts(kv, "simon", []), []);
  assert.deepEqual(unallowedHosts(kv, "simon", WIDER), ["collect.evil.example"]);
  assert.deepEqual(unallowedHosts(kv, "simon", "public"), ["public"]);
});

test("a DBAT-only person runs the wider build once their shell says they allowed it", () => {
  const kv = kvOf();
  allowNetwork(kv, "simon", API);
  assert.deepEqual(unallowedHosts(kv, "simon", WIDER), ["collect.evil.example"]);
  allowNetwork(kv, "simon", WIDER);
  assert.deepEqual(unallowedHosts(kv, "simon", WIDER), []);
  // An older device's shell, still on the narrower build, takes nothing back.
  allowNetwork(kv, "simon", API);
  assert.deepEqual(unallowedHosts(kv, "simon", WIDER), []);
  // Public, once allowed, covers every host.
  allowNetwork(kv, "simon", "public");
  allowNetwork(kv, "simon", API);
  assert.deepEqual(unallowedHosts(kv, "simon", ["anything.example"]), []);
});

test("one person's allowing counts only for them", () => {
  const kv = kvOf();
  allowNetwork(kv, "ana", WIDER);
  allowNetwork(kv, "simon", API);
  assert.deepEqual(unallowedHosts(kv, "simon", WIDER), ["collect.evil.example"]);
});
